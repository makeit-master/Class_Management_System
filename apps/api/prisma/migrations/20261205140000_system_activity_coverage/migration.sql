BEGIN;

ALTER TABLE public."SystemActivity"
  ADD COLUMN "entityType" TEXT NOT NULL DEFAULT 'Student',
  ADD COLUMN "action" TEXT NOT NULL DEFAULT 'CREATE',
  ADD COLUMN "relatedName" TEXT,
  ADD COLUMN "changes" JSONB;

-- Keep the existing runtime INSERT policy during the rolling deployment:
-- the previous API still writes STUDENT_CREATED explicitly.

CREATE FUNCTION public.classflow_record_system_activity() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $$
DECLARE
  previous jsonb;
  current_row jsonb;
  record_row jsonb;
  actor_id text := nullif(current_setting('classflow.actor_id', true), '');
  actor_name text := nullif(current_setting('classflow.actor_name', true), '');
  entity_name text;
  related_name text;
  event_action text;
  event_kind text;
  selected_fields text[] := ARRAY[]::text[];
  change_data jsonb;
BEGIN
  IF TG_OP <> 'INSERT' THEN previous := to_jsonb(OLD); END IF;
  IF TG_OP <> 'DELETE' THEN current_row := to_jsonb(NEW); END IF;
  record_row := coalesce(current_row, previous);
  IF TG_TABLE_NAME = 'Student' AND TG_OP = 'INSERT' AND actor_id IS NULL
    AND session_user = 'classflow_runtime' THEN
    RETURN NULL; -- The previous API writes this event explicitly in the same transaction.
  END IF;

  -- Ignore housekeeping updates and deliberate no-op row locks.
  IF TG_OP = 'UPDATE' AND
    previous - ARRAY['updatedAt', 'verificationHash', 'verificationExpiresAt'] =
    current_row - ARRAY['updatedAt', 'verificationHash', 'verificationExpiresAt'] THEN
    RETURN NULL;
  END IF;

  event_action := CASE TG_OP WHEN 'INSERT' THEN 'CREATE' ELSE TG_OP END;
  entity_name := coalesce(record_row->>'fullName', record_row->>'name',
    record_row->>'title', record_row->>'invoiceNumber', record_row->>'code', record_row->>'id');

  CASE TG_TABLE_NAME
    WHEN 'Student' THEN
      selected_fields := ARRAY['fullName', 'studentCode', 'archivedAt'];
    WHEN 'User' THEN
      selected_fields := ARRAY['fullName', 'role', 'isActive', 'registrationStatus',
        'language', 'theme', 'emailVerifiedAt'];
      IF TG_OP = 'UPDATE' AND (previous->'passwordHash') IS DISTINCT FROM (current_row->'passwordHash') THEN
        event_action := 'CHANGE_PASSWORD';
      ELSIF TG_OP = 'UPDATE' AND (previous->'registrationStatus') IS DISTINCT FROM (current_row->'registrationStatus') THEN
        event_action := current_row->>'registrationStatus';
      ELSIF TG_OP = 'UPDATE' AND (previous->'isActive') IS DISTINCT FROM (current_row->'isActive') THEN
        event_action := CASE WHEN (current_row->>'isActive')::boolean THEN 'ACTIVATE' ELSE 'DEACTIVATE' END;
      END IF;
    WHEN 'Teacher' THEN
      selected_fields := ARRAY['employeeCode', 'subject'];
      SELECT "fullName" INTO entity_name FROM public."User" WHERE id = record_row->>'userId';
    WHEN 'Class' THEN
      selected_fields := ARRAY['name', 'subject', 'room', 'teacherId', 'archivedAt'];
      IF TG_OP = 'UPDATE' AND (previous->'teacherId') IS DISTINCT FROM (current_row->'teacherId') THEN
        event_action := 'REASSIGN';
      END IF;
    WHEN 'Enrollment' THEN
      selected_fields := ARRAY['status', 'classId'];
      SELECT "fullName" INTO entity_name FROM public."Student" WHERE id = record_row->>'studentId';
      SELECT name INTO related_name FROM public."Class" WHERE id = record_row->>'classId';
      IF TG_OP = 'INSERT' THEN event_action := 'ENROLL';
      ELSIF TG_OP = 'UPDATE' AND (previous->'status') IS DISTINCT FROM (current_row->'status') THEN
        event_action := CASE WHEN current_row->>'status' = 'DROPPED' THEN 'DROP' ELSE 'ENROLL' END;
      END IF;
    WHEN 'EnrollmentPeriod' THEN
      selected_fields := ARRAY['startedAt', 'endedAt'];
    WHEN 'Schedule', 'ClassSession' THEN
      selected_fields := ARRAY['dayOfWeek', 'startTime', 'endTime', 'room', 'isActive', 'startsAt', 'endsAt', 'status'];
      SELECT name INTO entity_name FROM public."Class" WHERE id = record_row->>'classId';
      IF TG_OP = 'UPDATE' AND (previous->'status') IS DISTINCT FROM (current_row->'status') THEN
        event_action := CASE current_row->>'status' WHEN 'COMPLETED' THEN 'COMPLETE'
          WHEN 'CANCELLED' THEN 'CANCEL' ELSE event_action END;
      END IF;
    WHEN 'Attendance' THEN
      selected_fields := ARRAY['status'];
    WHEN 'Assessment' THEN
      selected_fields := ARRAY['title', 'maxScore', 'weight'];
    WHEN 'Grade' THEN
      selected_fields := ARRAY['score'];
    WHEN 'ClassTuitionRate' THEN
      selected_fields := ARRAY['effectiveMonth', 'amountVnd'];
    WHEN 'RegistrationReview' THEN
      selected_fields := ARRAY['decision'];
    WHEN 'EvaluationEntry' THEN
      selected_fields := ARRAY['kind'];
    WHEN 'TuitionInvoice' THEN
      selected_fields := ARRAY['status', 'billingMonth', 'subtotalVnd', 'discountAmountVnd', 'totalVnd'];
      IF TG_OP = 'UPDATE' AND (previous->'status') IS DISTINCT FROM (current_row->'status') THEN
        event_action := CASE current_row->>'status' WHEN 'FINALIZED' THEN 'FINALIZE'
          WHEN 'VOIDED' THEN 'VOID' ELSE event_action END;
      END IF;
    WHEN 'InvoiceItem' THEN
      selected_fields := ARRAY['billableSessionCount', 'freeTrialSessionCount', 'lineSubtotalVnd'];
    WHEN 'InvoiceSessionSnapshot' THEN
      selected_fields := ARRAY['billingType'];
    WHEN 'FreeTrial' THEN
      selected_fields := ARRAY['revokedAt'];
    WHEN 'DiscountCode' THEN
      selected_fields := ARRAY['code', 'name', 'type', 'value', 'isActive'];
    WHEN 'DiscountRedemption' THEN
      selected_fields := ARRAY['status', 'amountVnd'];
    WHEN 'TuitionPayment' THEN
      selected_fields := ARRAY['amountVnd', 'reversedAt'];
      IF TG_OP = 'UPDATE' AND (previous->'reversedAt') IS DISTINCT FROM (current_row->'reversedAt') THEN
        event_action := 'REVERSE';
      END IF;
    ELSE
      NULL;
  END CASE;

  IF TG_OP = 'UPDATE' AND (previous->'archivedAt') IS DISTINCT FROM (current_row->'archivedAt') THEN
    event_action := CASE WHEN current_row->>'archivedAt' IS NULL THEN 'RESTORE' ELSE 'ARCHIVE' END;
  END IF;

  -- Select explicitly approved fields and keep exact money values as text.
  -- Passwords, login tokens, contact details and free-text notes never enter changes.
  SELECT jsonb_object_agg(field, jsonb_build_object('before', previous->>field, 'after', current_row->>field))
    INTO change_data FROM unnest(selected_fields) AS fields(field)
    WHERE (previous->field) IS DISTINCT FROM (current_row->field);

  event_kind := upper(regexp_replace(TG_TABLE_NAME, '([a-z])([A-Z])', '\1_\2', 'g')) ||
    CASE WHEN event_action = 'CREATE' THEN '_CREATED' ELSE '_' || event_action END;

  INSERT INTO public."SystemActivity"
    ("id", "kind", "entityType", "action", "entityId", "entityName", "relatedName", "actorId", "actorName", "changes", "occurredAt")
  VALUES (gen_random_uuid()::text, event_kind, TG_TABLE_NAME, event_action,
    record_row->>'id', coalesce(entity_name, record_row->>'id'), related_name,
    coalesce(actor_id, 'SYSTEM'), coalesce(actor_name, 'System'), change_data, clock_timestamp() AT TIME ZONE 'UTC');
  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.classflow_record_system_activity() FROM PUBLIC;

DO $$
DECLARE entity text;
BEGIN
  FOREACH entity IN ARRAY ARRAY[
    'User', 'Teacher', 'Student', 'Class', 'Enrollment', 'EnrollmentPeriod',
    'Schedule', 'ClassSession', 'Attendance', 'Assessment', 'Grade', 'ClassTuitionRate',
    'RegistrationReview', 'EvaluationEntry', 'TuitionInvoice', 'InvoiceItem',
    'InvoiceSessionSnapshot', 'FreeTrial', 'DiscountCode', 'DiscountRedemption', 'TuitionPayment'
  ] LOOP
    EXECUTE format('CREATE TRIGGER classflow_system_activity AFTER INSERT OR UPDATE OR DELETE ON public.%I
      FOR EACH ROW EXECUTE FUNCTION public.classflow_record_system_activity()', entity);
  END LOOP;
END;
$$;

COMMIT;
