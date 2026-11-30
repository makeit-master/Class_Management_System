BEGIN;

-- CreateEnum
CREATE TYPE "TuitionInvoiceStatus" AS ENUM ('DRAFT', 'FINALIZED', 'VOIDED');

-- CreateEnum
CREATE TYPE "InvoiceSessionBillingType" AS ENUM ('BILLABLE', 'FREE_TRIAL');

-- CreateEnum
CREATE TYPE "DiscountType" AS ENUM ('PERCENTAGE', 'FIXED_AMOUNT');

-- CreateEnum
CREATE TYPE "DiscountRedemptionStatus" AS ENUM ('APPLIED', 'REVERSED');

-- CreateTable
CREATE TABLE "TuitionInvoice" (
    "id" UUID NOT NULL,
    "invoiceNumber" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "billingMonth" VARCHAR(7) NOT NULL,
    "studentNameSnapshot" TEXT NOT NULL,
    "studentCodeSnapshot" TEXT NOT NULL,
    "status" "TuitionInvoiceStatus" NOT NULL DEFAULT 'DRAFT',
    "subtotalVnd" BIGINT NOT NULL DEFAULT 0,
    "discountAmountVnd" BIGINT NOT NULL DEFAULT 0,
    "totalVnd" BIGINT NOT NULL DEFAULT 0,
    "selectedDiscountId" UUID,
    "draftRevision" INTEGER NOT NULL DEFAULT 0,
    "draftSourceHash" VARCHAR(64),
    "draftCalculatedAt" TIMESTAMP(3),
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "finalizedById" TEXT,
    "finalizedAt" TIMESTAMP(3),
    "voidedById" TEXT,
    "voidedAt" TIMESTAMP(3),
    "voidReason" TEXT,
    "replacesInvoiceId" UUID,

    CONSTRAINT "TuitionInvoice_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "InvoiceItem" (
    "id" UUID NOT NULL,
    "invoiceId" UUID NOT NULL,
    "enrollmentId" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "classId" TEXT NOT NULL,
    "classNameSnapshot" TEXT NOT NULL,
    "effectiveRateMonth" VARCHAR(7),
    "ratePerSessionVnd" INTEGER,
    "attendedSessions" INTEGER NOT NULL,
    "freeTrialSessions" INTEGER NOT NULL,
    "billableSessions" INTEGER NOT NULL,
    "amountVnd" BIGINT NOT NULL,

    CONSTRAINT "InvoiceItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "InvoiceSessionSnapshot" (
    "id" UUID NOT NULL,
    "invoiceItemId" UUID NOT NULL,
    "enrollmentId" TEXT NOT NULL,
    "classId" TEXT NOT NULL,
    "sessionId" TEXT NOT NULL,
    "sessionStartsAtSnapshot" TIMESTAMP(3) NOT NULL,
    "billingType" "InvoiceSessionBillingType" NOT NULL,
    "freeTrialId" UUID,
    "amountVnd" BIGINT NOT NULL,

    CONSTRAINT "InvoiceSessionSnapshot_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FreeTrial" (
    "id" UUID NOT NULL,
    "enrollmentId" TEXT NOT NULL,
    "classId" TEXT NOT NULL,
    "sessionId" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "isOverride" BOOLEAN NOT NULL DEFAULT false,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revokedById" TEXT,
    "revokedAt" TIMESTAMP(3),
    "revocationReason" TEXT,

    CONSTRAINT "FreeTrial_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DiscountCode" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "type" "DiscountType" NOT NULL,
    "value" DECIMAL(24,4) NOT NULL,
    "validFrom" TIMESTAMP(3),
    "validUntil" TIMESTAMP(3),
    "globalUsageLimit" INTEGER,
    "perStudentUsageLimit" INTEGER,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedById" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DiscountCode_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DiscountRedemption" (
    "id" UUID NOT NULL,
    "discountCodeId" UUID NOT NULL,
    "invoiceId" UUID NOT NULL,
    "studentId" TEXT NOT NULL,
    "codeSnapshot" TEXT NOT NULL,
    "typeSnapshot" "DiscountType" NOT NULL,
    "valueSnapshot" DECIMAL(24,4) NOT NULL,
    "discountAmountVnd" BIGINT NOT NULL,
    "status" "DiscountRedemptionStatus" NOT NULL DEFAULT 'APPLIED',
    "appliedAt" TIMESTAMP(3) NOT NULL,
    "reversedAt" TIMESTAMP(3),

    CONSTRAINT "DiscountRedemption_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "TuitionInvoice_invoiceNumber_key" ON "TuitionInvoice"("invoiceNumber");

-- CreateIndex
CREATE UNIQUE INDEX "TuitionInvoice_replacesInvoiceId_key" ON "TuitionInvoice"("replacesInvoiceId");

-- CreateIndex
CREATE INDEX "TuitionInvoice_studentId_billingMonth_idx" ON "TuitionInvoice"("studentId", "billingMonth");

-- CreateIndex
CREATE INDEX "TuitionInvoice_billingMonth_status_idx" ON "TuitionInvoice"("billingMonth", "status");

-- CreateIndex
CREATE INDEX "TuitionInvoice_selectedDiscountId_idx" ON "TuitionInvoice"("selectedDiscountId");

-- CreateIndex
CREATE UNIQUE INDEX "TuitionInvoice_id_studentId_key" ON "TuitionInvoice"("id", "studentId");

-- CreateIndex
CREATE UNIQUE INDEX "TuitionInvoice_id_studentId_billingMonth_key" ON "TuitionInvoice"("id", "studentId", "billingMonth");

-- CreateIndex
CREATE UNIQUE INDEX "TuitionInvoice_replacesInvoiceId_studentId_billingMonth_key" ON "TuitionInvoice"("replacesInvoiceId", "studentId", "billingMonth");

-- CreateIndex
CREATE UNIQUE INDEX "TuitionInvoice_active_student_month_key" ON "TuitionInvoice"("studentId", "billingMonth") WHERE ("status" IN ('DRAFT', 'FINALIZED'));

-- CreateIndex
CREATE INDEX "InvoiceItem_enrollmentId_idx" ON "InvoiceItem"("enrollmentId");

-- CreateIndex
CREATE UNIQUE INDEX "InvoiceItem_invoiceId_classId_key" ON "InvoiceItem"("invoiceId", "classId");

-- CreateIndex
CREATE UNIQUE INDEX "InvoiceItem_id_enrollmentId_classId_key" ON "InvoiceItem"("id", "enrollmentId", "classId");

-- CreateIndex
CREATE INDEX "InvoiceSessionSnapshot_sessionId_idx" ON "InvoiceSessionSnapshot"("sessionId");

-- CreateIndex
CREATE INDEX "InvoiceSessionSnapshot_freeTrialId_idx" ON "InvoiceSessionSnapshot"("freeTrialId");

-- CreateIndex
CREATE UNIQUE INDEX "InvoiceSessionSnapshot_invoiceItemId_sessionId_key" ON "InvoiceSessionSnapshot"("invoiceItemId", "sessionId");

-- CreateIndex
CREATE INDEX "FreeTrial_enrollmentId_sessionId_idx" ON "FreeTrial"("enrollmentId", "sessionId");

-- CreateIndex
CREATE INDEX "FreeTrial_classId_sessionId_idx" ON "FreeTrial"("classId", "sessionId");

-- CreateIndex
CREATE INDEX "FreeTrial_sessionId_idx" ON "FreeTrial"("sessionId");

-- CreateIndex
CREATE UNIQUE INDEX "FreeTrial_id_enrollmentId_sessionId_key" ON "FreeTrial"("id", "enrollmentId", "sessionId");

-- CreateIndex
CREATE UNIQUE INDEX "FreeTrial_active_enrollment_session_key" ON "FreeTrial"("enrollmentId", "sessionId") WHERE ("revokedAt" IS NULL);

-- CreateIndex
CREATE UNIQUE INDEX "DiscountCode_code_key" ON "DiscountCode"("code");

-- CreateIndex
CREATE UNIQUE INDEX "DiscountRedemption_invoiceId_key" ON "DiscountRedemption"("invoiceId");

-- CreateIndex
CREATE INDEX "DiscountRedemption_discountCodeId_status_studentId_idx" ON "DiscountRedemption"("discountCodeId", "status", "studentId");

-- CreateIndex
CREATE UNIQUE INDEX "DiscountRedemption_invoiceId_studentId_key" ON "DiscountRedemption"("invoiceId", "studentId");

-- CreateIndex
CREATE UNIQUE INDEX "Enrollment_id_studentId_classId_key" ON "Enrollment"("id", "studentId", "classId");

-- CreateIndex
CREATE UNIQUE INDEX "Enrollment_id_classId_key" ON "Enrollment"("id", "classId");

-- CreateIndex
CREATE UNIQUE INDEX "ClassSession_id_classId_key" ON "ClassSession"("id", "classId");

-- AddForeignKey
ALTER TABLE "TuitionInvoice" ADD CONSTRAINT "TuitionInvoice_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "Student"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "TuitionInvoice" ADD CONSTRAINT "TuitionInvoice_selectedDiscountId_fkey" FOREIGN KEY ("selectedDiscountId") REFERENCES "DiscountCode"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "TuitionInvoice" ADD CONSTRAINT "TuitionInvoice_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "TuitionInvoice" ADD CONSTRAINT "TuitionInvoice_finalizedById_fkey" FOREIGN KEY ("finalizedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "TuitionInvoice" ADD CONSTRAINT "TuitionInvoice_voidedById_fkey" FOREIGN KEY ("voidedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "TuitionInvoice" ADD CONSTRAINT "TuitionInvoice_replacesInvoiceId_studentId_billingMonth_fkey" FOREIGN KEY ("replacesInvoiceId", "studentId", "billingMonth") REFERENCES "TuitionInvoice"("id", "studentId", "billingMonth") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "InvoiceItem" ADD CONSTRAINT "InvoiceItem_invoiceId_studentId_fkey" FOREIGN KEY ("invoiceId", "studentId") REFERENCES "TuitionInvoice"("id", "studentId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "InvoiceItem" ADD CONSTRAINT "InvoiceItem_enrollmentId_studentId_classId_fkey" FOREIGN KEY ("enrollmentId", "studentId", "classId") REFERENCES "Enrollment"("id", "studentId", "classId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "InvoiceSessionSnapshot" ADD CONSTRAINT "InvoiceSessionSnapshot_invoiceItemId_enrollmentId_classId_fkey" FOREIGN KEY ("invoiceItemId", "enrollmentId", "classId") REFERENCES "InvoiceItem"("id", "enrollmentId", "classId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "InvoiceSessionSnapshot" ADD CONSTRAINT "InvoiceSessionSnapshot_sessionId_classId_fkey" FOREIGN KEY ("sessionId", "classId") REFERENCES "ClassSession"("id", "classId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "InvoiceSessionSnapshot" ADD CONSTRAINT "InvoiceSessionSnapshot_freeTrialId_enrollmentId_sessionId_fkey" FOREIGN KEY ("freeTrialId", "enrollmentId", "sessionId") REFERENCES "FreeTrial"("id", "enrollmentId", "sessionId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "FreeTrial" ADD CONSTRAINT "FreeTrial_enrollmentId_classId_fkey" FOREIGN KEY ("enrollmentId", "classId") REFERENCES "Enrollment"("id", "classId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "FreeTrial" ADD CONSTRAINT "FreeTrial_sessionId_classId_fkey" FOREIGN KEY ("sessionId", "classId") REFERENCES "ClassSession"("id", "classId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "FreeTrial" ADD CONSTRAINT "FreeTrial_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "FreeTrial" ADD CONSTRAINT "FreeTrial_revokedById_fkey" FOREIGN KEY ("revokedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "DiscountCode" ADD CONSTRAINT "DiscountCode_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "DiscountCode" ADD CONSTRAINT "DiscountCode_updatedById_fkey" FOREIGN KEY ("updatedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "DiscountRedemption" ADD CONSTRAINT "DiscountRedemption_discountCodeId_fkey" FOREIGN KEY ("discountCodeId") REFERENCES "DiscountCode"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "DiscountRedemption" ADD CONSTRAINT "DiscountRedemption_invoiceId_studentId_fkey" FOREIGN KEY ("invoiceId", "studentId") REFERENCES "TuitionInvoice"("id", "studentId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Database checks complement the Prisma types.
ALTER TABLE "TuitionInvoice"
    ADD CONSTRAINT "TuitionInvoice_month_check" CHECK (
        "billingMonth" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$' AND left("billingMonth", 4) <> '0000'
    ),
    ADD CONSTRAINT "TuitionInvoice_amounts_check" CHECK (
        "subtotalVnd" >= 0 AND "discountAmountVnd" BETWEEN 0 AND "subtotalVnd"
        AND "totalVnd" = "subtotalVnd" - "discountAmountVnd"
    ),
    ADD CONSTRAINT "TuitionInvoice_draft_calculation_check" CHECK (
        "draftRevision" >= 0
        AND ("draftSourceHash" IS NULL) = ("draftCalculatedAt" IS NULL)
        AND ("draftSourceHash" IS NULL OR "draftSourceHash" ~ '^[0-9a-f]{64}$')
        AND ("status" = 'DRAFT' OR ("draftSourceHash" IS NOT NULL AND "selectedDiscountId" IS NULL))
    ),
    ADD CONSTRAINT "TuitionInvoice_lifecycle_check" CHECK (
        ("status" <> 'DRAFT') = ("finalizedById" IS NOT NULL)
        AND ("status" <> 'DRAFT') = ("finalizedAt" IS NOT NULL)
        AND ("status" = 'VOIDED') = ("voidedById" IS NOT NULL)
        AND ("status" = 'VOIDED') = ("voidedAt" IS NOT NULL)
        AND ("status" = 'VOIDED') = ("voidReason" IS NOT NULL)
        AND ("finalizedAt" IS NULL OR "finalizedAt" >= "createdAt")
        AND ("voidedAt" IS NULL OR ("voidedAt" >= "finalizedAt" AND "voidReason" ~ '[^[:space:]]'))
    ),
    ADD CONSTRAINT "TuitionInvoice_no_self_replacement_check" CHECK ("replacesInvoiceId" <> "id");

ALTER TABLE "InvoiceItem"
    ADD CONSTRAINT "InvoiceItem_counts_check" CHECK (
        "attendedSessions" >= 0 AND "freeTrialSessions" >= 0 AND "billableSessions" >= 0
        AND "attendedSessions" = "freeTrialSessions"::bigint + "billableSessions"::bigint
    ),
    ADD CONSTRAINT "InvoiceItem_rate_and_amount_check" CHECK (
        ("effectiveRateMonth" IS NULL) = ("ratePerSessionVnd" IS NULL)
        AND ("effectiveRateMonth" IS NULL OR (
            "effectiveRateMonth" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$' AND left("effectiveRateMonth", 4) <> '0000'
        ))
        AND ("ratePerSessionVnd" IS NULL OR "ratePerSessionVnd" >= 0)
        AND "amountVnd" = COALESCE("ratePerSessionVnd", 0)::bigint * "billableSessions"
    );

ALTER TABLE "InvoiceSessionSnapshot"
    ADD CONSTRAINT "InvoiceSessionSnapshot_billing_check" CHECK (
        "amountVnd" >= 0 AND (
            ("billingType" = 'BILLABLE' AND "freeTrialId" IS NULL)
            OR ("billingType" = 'FREE_TRIAL' AND "freeTrialId" IS NOT NULL AND "amountVnd" = 0)
        )
    );

ALTER TABLE "FreeTrial"
    ADD CONSTRAINT "FreeTrial_audit_check" CHECK (
        "reason" ~ '[^[:space:]]'
        AND ("revokedAt" IS NULL) = ("revokedById" IS NULL)
        AND ("revokedAt" IS NULL) = ("revocationReason" IS NULL)
        AND ("revokedAt" IS NULL OR ("revokedAt" >= "createdAt" AND "revocationReason" ~ '[^[:space:]]'))
    );

ALTER TABLE "DiscountCode"
    ADD CONSTRAINT "DiscountCode_normalized_code_check" CHECK ("code" COLLATE "C" ~ '^[A-Z0-9_-]+$'),
    ADD CONSTRAINT "DiscountCode_value_check" CHECK (
        "value" > 0 AND (
            ("type" = 'PERCENTAGE' AND "value" <= 100)
            OR ("type" = 'FIXED_AMOUNT' AND "value" <= 9223372036854775807 AND trunc("value") = "value")
        )
    ),
    ADD CONSTRAINT "DiscountCode_validity_check" CHECK (
        ("validFrom" IS NULL OR "validUntil" IS NULL OR "validFrom" < "validUntil")
        AND ("globalUsageLimit" IS NULL OR "globalUsageLimit" > 0)
        AND ("perStudentUsageLimit" IS NULL OR "perStudentUsageLimit" > 0)
        AND "updatedAt" >= "createdAt"
    );

ALTER TABLE "DiscountRedemption"
    ADD CONSTRAINT "DiscountRedemption_snapshot_check" CHECK (
        "codeSnapshot" COLLATE "C" ~ '^[A-Z0-9_-]+$'
        AND "discountAmountVnd" >= 0 AND "valueSnapshot" > 0 AND (
            ("typeSnapshot" = 'PERCENTAGE' AND "valueSnapshot" <= 100)
            OR ("typeSnapshot" = 'FIXED_AMOUNT' AND "valueSnapshot" <= 9223372036854775807
                AND trunc("valueSnapshot") = "valueSnapshot")
        )
    ),
    ADD CONSTRAINT "DiscountRedemption_lifecycle_check" CHECK (
        ("status" = 'REVERSED') = ("reversedAt" IS NOT NULL)
        AND ("reversedAt" IS NULL OR "reversedAt" >= "appliedAt")
    );

-- Every invoice starts as a draft. A replacement can only point backwards to a
-- previously voided invoice. The composite FK also requires the same student and month.
CREATE FUNCTION classflow_guard_tuition_invoice() RETURNS trigger
LANGUAGE plpgsql SET search_path FROM CURRENT AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'Invoice history cannot be deleted' USING ERRCODE = '23514';
    END IF;
    IF TG_OP = 'INSERT' THEN
        IF NEW."status" <> 'DRAFT' THEN
            RAISE EXCEPTION 'An invoice must start as a draft' USING ERRCODE = '23514';
        END IF;
        IF NEW."replacesInvoiceId" IS NOT NULL AND NEW."replacesInvoiceId" <> NEW."id" AND NOT EXISTS (
            SELECT 1 FROM "TuitionInvoice"
            WHERE "id" = NEW."replacesInvoiceId" AND "status" = 'VOIDED' AND "voidedAt" <= NEW."createdAt"
        ) THEN
            RAISE EXCEPTION 'A replacement requires a previously voided invoice' USING ERRCODE = '23514';
        END IF;
        RETURN NEW;
    END IF;
    IF (NEW."id", NEW."invoiceNumber", NEW."studentId", NEW."billingMonth", NEW."replacesInvoiceId",
        NEW."createdAt", NEW."createdById") IS DISTINCT FROM
       (OLD."id", OLD."invoiceNumber", OLD."studentId", OLD."billingMonth", OLD."replacesInvoiceId",
        OLD."createdAt", OLD."createdById") THEN
        RAISE EXCEPTION 'Invoice identity is immutable' USING ERRCODE = '23514';
    END IF;
    IF OLD."status" = 'VOIDED' OR (OLD."status" = 'FINALIZED' AND (
        NEW."status" <> 'VOIDED'
        OR (to_jsonb(NEW) - ARRAY['status', 'updatedAt', 'voidedAt', 'voidedById', 'voidReason'])
           IS DISTINCT FROM
           (to_jsonb(OLD) - ARRAY['status', 'updatedAt', 'voidedAt', 'voidedById', 'voidReason'])
    )) THEN
        RAISE EXCEPTION 'A finalized invoice can only be voided without changing its snapshot' USING ERRCODE = '23514';
    END IF;
    IF OLD."status" = 'DRAFT' AND (
        NEW."status" = 'VOIDED' OR NEW."draftRevision" < OLD."draftRevision"
    ) THEN
        RAISE EXCEPTION 'Invalid draft transition or revision' USING ERRCODE = '23514';
    END IF;
    IF OLD."status" = 'DRAFT' AND NEW."status" = 'FINALIZED' AND EXISTS (
        SELECT 1 FROM "InvoiceItem" AS item
        WHERE item."invoiceId" = OLD."id" AND item."ratePerSessionVnd" IS NULL
            AND (item."billableSessions" > 0 OR EXISTS (
                SELECT 1 FROM "InvoiceSessionSnapshot" AS snapshot
                WHERE snapshot."invoiceItemId" = item."id" AND snapshot."billingType" = 'BILLABLE'
            ))
    ) THEN
        RAISE EXCEPTION 'A billable session is missing a tuition rate' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER tuition_invoice_guard BEFORE INSERT OR UPDATE OR DELETE ON "TuitionInvoice"
    FOR EACH ROW EXECUTE FUNCTION classflow_guard_tuition_invoice();

-- Bump the parent revision on every child write. This takes a row write lock
-- shared with finalization and makes optimistic draft updates detect child changes.
CREATE FUNCTION classflow_guard_invoice_detail() RETURNS trigger
LANGUAGE plpgsql SET search_path FROM CURRENT AS $$
DECLARE
    target_invoice uuid;
    target_item uuid;
BEGIN
    IF TG_TABLE_NAME = 'InvoiceItem' THEN
        IF TG_OP = 'UPDATE' AND (NEW."id", NEW."invoiceId", NEW."enrollmentId", NEW."studentId", NEW."classId")
            IS DISTINCT FROM (OLD."id", OLD."invoiceId", OLD."enrollmentId", OLD."studentId", OLD."classId") THEN
            RAISE EXCEPTION 'Invoice item identity is immutable' USING ERRCODE = '23514';
        END IF;
        target_invoice := CASE WHEN TG_OP = 'DELETE' THEN OLD."invoiceId" ELSE NEW."invoiceId" END;
    ELSE
        IF TG_OP = 'UPDATE' AND (NEW."id", NEW."invoiceItemId", NEW."enrollmentId", NEW."classId", NEW."sessionId")
            IS DISTINCT FROM (OLD."id", OLD."invoiceItemId", OLD."enrollmentId", OLD."classId", OLD."sessionId") THEN
            RAISE EXCEPTION 'Session snapshot identity is immutable' USING ERRCODE = '23514';
        END IF;
        target_item := CASE WHEN TG_OP = 'DELETE' THEN OLD."invoiceItemId" ELSE NEW."invoiceItemId" END;
        SELECT "invoiceId" INTO target_invoice FROM "InvoiceItem" WHERE "id" = target_item;
    END IF;

    IF target_invoice IS NULL THEN
        RAISE EXCEPTION 'Invoice item does not exist' USING ERRCODE = '23503';
    END IF;
    UPDATE "TuitionInvoice" SET "draftRevision" = "draftRevision" + 1
        WHERE "id" = target_invoice AND "status" = 'DRAFT';
    IF NOT FOUND THEN
        IF EXISTS (SELECT 1 FROM "TuitionInvoice" WHERE "id" = target_invoice) THEN
            RAISE EXCEPTION 'Invoice details can only be edited while in draft' USING ERRCODE = '23514';
        END IF;
        RAISE EXCEPTION 'Invoice does not exist or is not visible' USING ERRCODE = '23503';
    END IF;
    IF TG_OP = 'DELETE' THEN
        RETURN OLD;
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER invoice_item_guard BEFORE INSERT OR UPDATE OR DELETE ON "InvoiceItem"
    FOR EACH ROW EXECUTE FUNCTION classflow_guard_invoice_detail();
CREATE TRIGGER invoice_session_snapshot_guard BEFORE INSERT OR UPDATE OR DELETE ON "InvoiceSessionSnapshot"
    FOR EACH ROW EXECUTE FUNCTION classflow_guard_invoice_detail();

CREATE FUNCTION classflow_guard_free_trial() RETURNS trigger
LANGUAGE plpgsql SET search_path FROM CURRENT AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'Free trial history cannot be deleted' USING ERRCODE = '23514';
    END IF;
    IF TG_OP = 'INSERT' THEN
        IF NEW."revokedAt" IS NOT NULL THEN
            RAISE EXCEPTION 'A free trial must be created before revocation' USING ERRCODE = '23514';
        END IF;
    ELSIF OLD."revokedAt" IS NOT NULL OR NEW."revokedAt" IS NULL
        OR (to_jsonb(NEW) - ARRAY['revokedAt', 'revokedById', 'revocationReason'])
           IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['revokedAt', 'revokedById', 'revocationReason']) THEN
        RAISE EXCEPTION 'A free trial can only be revoked once' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER free_trial_guard BEFORE INSERT OR UPDATE OR DELETE ON "FreeTrial"
    FOR EACH ROW EXECUTE FUNCTION classflow_guard_free_trial();

CREATE FUNCTION classflow_guard_discount_redemption() RETURNS trigger
LANGUAGE plpgsql SET search_path FROM CURRENT AS $$
DECLARE
    invoice "TuitionInvoice"%ROWTYPE;
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'Discount redemption history cannot be deleted' USING ERRCODE = '23514';
    END IF;
    SELECT * INTO invoice FROM "TuitionInvoice" WHERE "id" = NEW."invoiceId" FOR SHARE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Invoice does not exist or is not visible' USING ERRCODE = '23503';
    END IF;
    IF TG_OP = 'INSERT' THEN
        IF NEW."status" <> 'APPLIED' OR invoice."status" <> 'FINALIZED'
            OR NEW."discountAmountVnd" <> invoice."discountAmountVnd"
            OR NEW."appliedAt" <> invoice."finalizedAt" THEN
            RAISE EXCEPTION 'Redemption must match the finalization snapshot' USING ERRCODE = '23514';
        END IF;
    ELSIF OLD."status" <> 'APPLIED' OR NEW."status" <> 'REVERSED' OR invoice."status" <> 'VOIDED'
        OR NEW."reversedAt" IS DISTINCT FROM invoice."voidedAt"
        OR (to_jsonb(NEW) - ARRAY['status', 'reversedAt'])
           IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['status', 'reversedAt']) THEN
        RAISE EXCEPTION 'A redemption can only be reversed once at invoice voiding' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER discount_redemption_guard BEFORE INSERT OR UPDATE OR DELETE ON "DiscountRedemption"
    FOR EACH ROW EXECUTE FUNCTION classflow_guard_discount_redemption();

-- Follow the private ledger convention. Some Supabase projects grant new public
-- tables to Data API roles by default. Vanilla PostgreSQL lacks these roles.
ALTER TABLE "TuitionInvoice" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "InvoiceItem" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "InvoiceSessionSnapshot" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "FreeTrial" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "DiscountCode" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "DiscountRedemption" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON "TuitionInvoice", "InvoiceItem", "InvoiceSessionSnapshot", "FreeTrial", "DiscountCode", "DiscountRedemption" FROM PUBLIC;
DO $$
DECLARE
    api_role name;
BEGIN
    FOR api_role IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon', 'authenticated', 'service_role') LOOP
        EXECUTE format(
            'REVOKE ALL ON "TuitionInvoice", "InvoiceItem", "InvoiceSessionSnapshot", "FreeTrial", "DiscountCode", "DiscountRedemption" FROM %I',
            api_role
        );
    END LOOP;
END;
$$;

COMMIT;
