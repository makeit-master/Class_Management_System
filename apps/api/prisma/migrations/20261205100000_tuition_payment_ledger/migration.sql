BEGIN;

CREATE TABLE "TuitionPayment" (
    "id" UUID NOT NULL PRIMARY KEY,
    "invoiceId" UUID NOT NULL REFERENCES "TuitionInvoice"("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
    "amountVnd" BIGINT NOT NULL CHECK ("amountVnd" > 0),
    "recordedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "recordedById" TEXT NOT NULL REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
    "reversedAt" TIMESTAMP(3),
    "reversedById" TEXT REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
    "reversalReason" TEXT,
    CONSTRAINT "TuitionPayment_reversal_check" CHECK (
        ("reversedAt" IS NULL AND "reversedById" IS NULL AND "reversalReason" IS NULL)
        OR ("reversedAt" IS NOT NULL AND "reversedById" IS NOT NULL AND "reversalReason" IS NOT NULL
            AND "reversedAt" >= "recordedAt" AND "reversalReason" ~ '[^[:space:]]')
    )
);

CREATE INDEX "TuitionPayment_invoiceId_recordedAt_id_idx"
    ON "TuitionPayment"("invoiceId", "recordedAt", "id");

CREATE FUNCTION classflow_guard_tuition_payment() RETURNS trigger
LANGUAGE plpgsql SET search_path FROM CURRENT AS $$
DECLARE
    invoice "TuitionInvoice"%ROWTYPE;
    paid numeric;
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'Payment history cannot be deleted' USING ERRCODE = '23514';
    END IF;
    SELECT * INTO invoice FROM "TuitionInvoice" WHERE id=NEW."invoiceId" FOR UPDATE;
    IF NOT FOUND OR invoice.status <> 'FINALIZED' THEN
        RAISE EXCEPTION 'Payments require a finalized invoice' USING ERRCODE = '23514';
    END IF;
    IF TG_OP = 'INSERT' THEN
        SELECT coalesce(sum("amountVnd"),0) INTO paid FROM "TuitionPayment"
            WHERE "invoiceId"=NEW."invoiceId" AND "reversedAt" IS NULL;
        IF NEW."reversedAt" IS NOT NULL OR paid + NEW."amountVnd" > invoice."totalVnd" THEN
            RAISE EXCEPTION 'Invalid payment or amount exceeds balance' USING ERRCODE = '23514';
        END IF;
    ELSIF OLD."reversedAt" IS NOT NULL OR NEW."reversedAt" IS NULL OR
        (to_jsonb(NEW) - ARRAY['reversedAt','reversedById','reversalReason']) IS DISTINCT FROM
        (to_jsonb(OLD) - ARRAY['reversedAt','reversedById','reversalReason']) THEN
        RAISE EXCEPTION 'Payments can only be reversed once' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER tuition_payment_guard BEFORE INSERT OR UPDATE OR DELETE ON "TuitionPayment"
    FOR EACH ROW EXECUTE FUNCTION classflow_guard_tuition_payment();

CREATE FUNCTION classflow_guard_invoice_with_payments() RETURNS trigger
LANGUAGE plpgsql SET search_path FROM CURRENT AS $$
BEGIN
    IF NEW.status = 'VOIDED' AND EXISTS (
        SELECT FROM "TuitionPayment" WHERE "invoiceId"=OLD.id AND "reversedAt" IS NULL
    ) THEN
        RAISE EXCEPTION 'Reverse active payments before voiding this invoice' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER tuition_invoice_payment_guard BEFORE UPDATE OF status ON "TuitionInvoice"
    FOR EACH ROW EXECUTE FUNCTION classflow_guard_invoice_with_payments();

ALTER TABLE "TuitionPayment" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON "TuitionPayment" FROM PUBLIC;
DO $$
DECLARE audience text;
BEGIN
    FOR audience IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon','authenticated','service_role')
    LOOP
        EXECUTE format('REVOKE ALL ON "TuitionPayment" FROM %I', audience);
    END LOOP;
END;
$$;

COMMIT;
