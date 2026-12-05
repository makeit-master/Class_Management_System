BEGIN;
CREATE TABLE "SystemActivity" (
  "id" TEXT PRIMARY KEY,
  "kind" TEXT NOT NULL,
  "entityId" TEXT NOT NULL,
  "entityName" TEXT NOT NULL,
  "actorId" TEXT NOT NULL,
  "actorName" TEXT NOT NULL,
  "occurredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "SystemActivity_occurredAt_id_idx" ON "SystemActivity"("occurredAt", "id");

ALTER TABLE "SystemActivity" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON "SystemActivity" FROM PUBLIC;
DO $$
DECLARE audience text;
BEGIN
  FOR audience IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon', 'authenticated', 'service_role')
  LOOP
    EXECUTE format('REVOKE ALL ON "SystemActivity" FROM %I', audience);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'classflow_runtime') THEN
    GRANT SELECT, INSERT ON "SystemActivity" TO classflow_runtime;
    CREATE POLICY system_activity_runtime_select ON "SystemActivity"
      FOR SELECT TO classflow_runtime USING (true);
    CREATE POLICY system_activity_runtime_insert ON "SystemActivity"
      FOR INSERT TO classflow_runtime WITH CHECK (true);
  END IF;
END;
$$;
COMMIT;
