import { Router } from "express";
import { z } from "zod";

import { Prisma } from "../../generated/prisma/client.js";
import { requireAuth } from "../middleware/require-auth.js";
import { HttpError } from "../utils/http-error.js";
import { inClass, valid } from "../utils/grade-class-scope.js";

export const evaluationRouter = Router({ mergeParams: true });
evaluationRouter.use(requireAuth);

const uuid = z.uuid().transform((id) => id.toLowerCase());
const text = z.string().trim().min(1).max(2000);
const bonus = z
  .string()
  .trim()
  .regex(/^\d{1,35}(?:\.\d{1,30})?$/)
  .refine((value) => new Prisma.Decimal(value).gt(0))
  .transform((value) => new Prisma.Decimal(value).toFixed());
const fields = z.discriminatedUnion("kind", [
  z
    .strictObject({
      kind: z.literal("EVALUATION"),
      text,
      sessionId: uuid.optional(),
      periodId: uuid.optional(),
    })
    .refine(({ sessionId, periodId }) => !sessionId || !periodId),
  z.strictObject({ kind: z.literal("BONUS"), text, points: bonus }),
  z.strictObject({ kind: z.literal("REVERSAL"), text, reversesId: uuid }),
]);
type Params = { classId: string; enrollmentId: string };
const entrySelect = {
  id: true,
  kind: true,
  text: true,
  points: true,
  actorId: true,
  actorName: true,
  createdAt: true,
  sessionId: true,
  sessionStartsAt: true,
  periodId: true,
  periodStartedAt: true,
  periodEndedAt: true,
  reversesId: true,
} satisfies Prisma.EvaluationEntrySelect;

// PostgreSQL stores each amount exactly; keep the sum exact across all rows.
const Total = Prisma.Decimal.clone({ precision: 100 });

evaluationRouter.get<Params>("/:enrollmentId", async (req, res) => {
  const enrollmentId = valid(
    uuid,
    req.params.enrollmentId,
    "Invalid enrollment ID",
  );
  const data = await inClass(
    req.params.classId,
    req.authUser!,
    false,
    async (tx, classId) => {
      const enrollment = await tx.enrollment.findUnique({
        where: { id: enrollmentId, classId },
        select: {
          status: true,
          student: { select: { archivedAt: true } },
          periods: {
            orderBy: [{ startedAt: "desc" }, { id: "asc" }],
            select: { id: true, startedAt: true, endedAt: true },
          },
        },
      });
      if (!enrollment) throw new HttpError(404, "Enrollment not found");
      const entries = await tx.evaluationEntry.findMany({
        where: { enrollmentId },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        select: entrySelect,
      });
      const reversed = new Set(entries.map(({ reversesId }) => reversesId));
      const total = entries.reduce(
        (sum, entry) =>
          entry.points && !reversed.has(entry.id)
            ? sum.plus(entry.points)
            : sum,
        new Total(0),
      );
      return {
        writable:
          enrollment.status === "ACTIVE" && !enrollment.student.archivedAt,
        periods: enrollment.periods,
        entries,
        bonusTotal: total.toFixed(),
      };
    },
  );
  res.json({ success: true, data });
});

evaluationRouter.put<Params & { entryId: string }>(
  "/:enrollmentId/entries/:entryId",
  async (req, res) => {
    const enrollmentId = valid(
      uuid,
      req.params.enrollmentId,
      "Invalid enrollment ID",
    );
    const id = valid(uuid, req.params.entryId, "Invalid entry ID");
    const body = valid(fields, req.body, "Invalid evaluation or bonus entry");
    const user = req.authUser!;
    const data = await inClass(
      req.params.classId,
      user,
      true,
      async (tx, classId) => {
        // Serialize writes, reversals and retries with drops/reactivations.
        const [enrollment] = await tx.$queryRaw<
          { status: string; archivedAt: Date | null }[]
        >`
      SELECT e."status", s."archivedAt"
      FROM "Enrollment" e JOIN "Student" s ON s."id" = e."studentId"
      WHERE e."classId" = ${classId} AND e."id" = ${enrollmentId}
      FOR NO KEY UPDATE OF e FOR SHARE OF s
    `;
        if (!enrollment) throw new HttpError(404, "Enrollment not found");
        if (enrollment.status !== "ACTIVE" || enrollment.archivedAt) {
          throw new HttpError(
            409,
            "Only active enrollments and students can be updated",
          );
        }
        const requested = {
          kind: body.kind,
          text: body.text,
          points: body.kind === "BONUS" ? body.points : null,
          sessionId:
            body.kind === "EVALUATION" ? (body.sessionId ?? null) : null,
          periodId: body.kind === "EVALUATION" ? (body.periodId ?? null) : null,
          reversesId: body.kind === "REVERSAL" ? body.reversesId : null,
        };
        const existing = await tx.evaluationEntry.findUnique({
          where: { enrollmentId_id: { enrollmentId, id } },
          select: entrySelect,
        });
        if (existing) {
          if (
            existing.actorId !== user.id ||
            existing.kind !== requested.kind ||
            existing.text !== requested.text ||
            (existing.points?.toFixed() ?? null) !== requested.points ||
            existing.sessionId !== requested.sessionId ||
            existing.periodId !== requested.periodId ||
            existing.reversesId !== requested.reversesId
          )
            throw new HttpError(409, "Entry ID is already in use");
          return existing;
        }

        let context: Pick<
          Prisma.EvaluationEntryUncheckedCreateInput,
          "sessionStartsAt" | "periodStartedAt" | "periodEndedAt"
        > = {};
        if (requested.sessionId) {
          // Capture the date at write time so later schedule edits preserve the audit context.
          const [session] = await tx.$queryRaw<{ startsAt: Date }[]>`
        SELECT "startsAt" FROM "ClassSession"
        WHERE "classId" = ${classId} AND "id" = ${requested.sessionId}
          AND "status" = 'COMPLETED'
        FOR SHARE
      `;
          if (!session) throw new HttpError(404, "Completed session not found");
          const period = await tx.enrollmentPeriod.findFirst({
            where: {
              enrollmentId,
              startedAt: { lte: session.startsAt },
              OR: [{ endedAt: null }, { endedAt: { gt: session.startsAt } }],
            },
            select: { id: true },
          });
          if (!period)
            throw new HttpError(
              409,
              "Student was not enrolled at the session start",
            );
          context = { sessionStartsAt: session.startsAt };
        }
        if (requested.periodId) {
          const period = await tx.enrollmentPeriod.findFirst({
            where: { id: requested.periodId, enrollmentId },
            select: { startedAt: true, endedAt: true },
          });
          if (!period) throw new HttpError(404, "Enrollment period not found");
          context = {
            periodStartedAt: period.startedAt,
            periodEndedAt: period.endedAt,
          };
        }
        if (requested.reversesId) {
          const original = await tx.evaluationEntry.findUnique({
            where: {
              enrollmentId_id: { enrollmentId, id: requested.reversesId },
            },
            select: { kind: true, reversedBy: { select: { id: true } } },
          });
          if (!original) throw new HttpError(404, "Original entry not found");
          if (original.kind === "REVERSAL" || original.reversedBy) {
            throw new HttpError(409, "Entry cannot be reversed");
          }
        }
        return tx.evaluationEntry.create({
          data: {
            enrollmentId,
            id,
            ...requested,
            ...context,
            actorId: user.id,
            actorName: user.fullName,
          },
          select: entrySelect,
        });
      },
    );
    res.json({ success: true, data });
  },
);
