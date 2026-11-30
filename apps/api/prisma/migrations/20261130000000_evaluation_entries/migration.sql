-- CreateEnum
CREATE TYPE "EvaluationEntryKind" AS ENUM ('EVALUATION', 'BONUS', 'REVERSAL');

-- CreateTable
CREATE TABLE "EvaluationEntry" (
    "enrollmentId" TEXT NOT NULL,
    "id" TEXT NOT NULL,
    "kind" "EvaluationEntryKind" NOT NULL,
    "text" TEXT NOT NULL,
    "points" DECIMAL(65,30),
    "actorId" TEXT NOT NULL,
    "actorName" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sessionId" TEXT,
    "sessionStartsAt" TIMESTAMP(3),
    "periodId" TEXT,
    "periodStartedAt" TIMESTAMP(3),
    "periodEndedAt" TIMESTAMP(3),
    "reversesId" TEXT,

    CONSTRAINT "EvaluationEntry_pkey" PRIMARY KEY ("enrollmentId","id")
);

-- CreateIndex
CREATE INDEX "EvaluationEntry_enrollmentId_createdAt_id_idx" ON "EvaluationEntry"("enrollmentId", "createdAt", "id");

-- CreateIndex
CREATE INDEX "EvaluationEntry_actorId_idx" ON "EvaluationEntry"("actorId");

-- CreateIndex
CREATE UNIQUE INDEX "EvaluationEntry_enrollmentId_reversesId_key" ON "EvaluationEntry"("enrollmentId", "reversesId");

-- AddForeignKey
ALTER TABLE "EvaluationEntry" ADD CONSTRAINT "EvaluationEntry_enrollmentId_fkey" FOREIGN KEY ("enrollmentId") REFERENCES "Enrollment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EvaluationEntry" ADD CONSTRAINT "EvaluationEntry_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EvaluationEntry" ADD CONSTRAINT "EvaluationEntry_enrollmentId_reversesId_fkey" FOREIGN KEY ("enrollmentId", "reversesId") REFERENCES "EvaluationEntry"("enrollmentId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "EvaluationEntry" ADD CONSTRAINT "EvaluationEntry_valid_shape" CHECK (
    char_length(btrim("text")) BETWEEN 1 AND 2000
    AND ("sessionId" IS NULL) = ("sessionStartsAt" IS NULL)
    AND ("periodId" IS NULL) = ("periodStartedAt" IS NULL)
    AND ("periodId" IS NOT NULL OR "periodEndedAt" IS NULL)
    AND ("sessionId" IS NULL OR "periodId" IS NULL)
    AND (
        ("kind" = 'EVALUATION' AND "points" IS NULL AND "reversesId" IS NULL)
        OR ("kind" = 'BONUS' AND "points" IS NOT NULL AND "points" > 0
            AND "points" <> 'NaN'::numeric AND "sessionId" IS NULL
            AND "periodId" IS NULL AND "reversesId" IS NULL)
        OR ("kind" = 'REVERSAL' AND "points" IS NULL AND "sessionId" IS NULL
            AND "periodId" IS NULL AND "reversesId" IS NOT NULL AND "reversesId" <> "id")
    )
);

-- Keep student notes and ledger entries private from Supabase's public API roles.
ALTER TABLE "EvaluationEntry" ENABLE ROW LEVEL SECURITY;
