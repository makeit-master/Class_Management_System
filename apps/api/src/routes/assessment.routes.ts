import { Router } from "express";
import { z } from "zod";

import { Prisma } from "../../generated/prisma/client.js";
import { getPrisma } from "../lib/prisma.js";
import { requireAuth, type AuthUser } from "../middleware/require-auth.js";
import { HttpError } from "../utils/http-error.js";

export const assessmentRouter = Router({ mergeParams: true });
assessmentRouter.use(requireAuth);
export const gradebookRouter = Router({ mergeParams: true });
gradebookRouter.use(requireAuth);

const idSchema = z.uuid();
const hasScorePrecision = (value: number) =>
  new Prisma.Decimal(value).decimalPlaces() <= 2;
const weightSchema = z
  .number()
  .positive()
  .max(999.99)
  .refine(hasScorePrecision);
const fields = z.strictObject({
  title: z.string().trim().min(1).max(120),
  maxScore: z.number().positive().max(999999.99).refine(hasScorePrecision),
  weight: weightSchema.nullable().optional(),
});
const changes = fields
  .partial()
  .refine((value) => Object.keys(value).length > 0);

function valid<T>(schema: z.ZodType<T>, input: unknown, message: string): T {
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw new HttpError(400, message);
  return parsed.data;
}

async function inClass<T>(
  rawClassId: unknown,
  user: AuthUser,
  write: boolean,
  run: (tx: Prisma.TransactionClient, classId: string) => Promise<T>,
) {
  const classId = valid(idSchema, rawClassId, "Invalid class ID");
  if (user.role === "TEACHER" && !user.teacherId) {
    throw new HttpError(403, "Teacher profile required");
  }

  return getPrisma().$transaction(
    async (tx) => {
      // Serialize with class archive and teacher reassignment before checking scope.
      const [row] = await tx.$queryRaw<
        { teacherId: string; archivedAt: Date | null }[]
      >`
      SELECT "teacherId", "archivedAt" FROM "Class"
      WHERE "id" = ${classId} FOR SHARE
    `;
      if (
        !row ||
        (user.role === "TEACHER" && row.teacherId !== user.teacherId)
      ) {
        throw new HttpError(404, "Class not found");
      }
      if (row.archivedAt) {
        if (write)
          throw new HttpError(409, "Archived classes cannot be updated");
        throw new HttpError(404, "Class not found");
      }
      return run(tx, classId);
    },
    { isolationLevel: "ReadCommitted", timeout: 15_000 },
  );
}

async function lockAssessment(
  tx: Prisma.TransactionClient,
  classId: string,
  id: string,
) {
  // Score writers must also lock this row before reading maxScore or writing a grade.
  const [row] = await tx.$queryRaw<{ id: string }[]>`
    SELECT "id" FROM "Assessment"
    WHERE "id" = ${id} AND "classId" = ${classId} FOR UPDATE
  `;
  if (!row) throw new HttpError(404, "Assessment not found");
}

assessmentRouter.get<{ classId: string }>("/", async (req, res) => {
  const data = await inClass(
    req.params.classId,
    req.authUser!,
    false,
    (tx, classId) =>
      tx.assessment.findMany({
        where: { classId },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      }),
  );
  res.json({ success: true, data });
});

assessmentRouter.post<{ classId: string }>("/", async (req, res) => {
  const body = valid(fields, req.body, "Invalid assessment information");
  const data = await inClass(
    req.params.classId,
    req.authUser!,
    true,
    (tx, classId) => tx.assessment.create({ data: { classId, ...body } }),
  );
  res.status(201).json({ success: true, data });
});

type AssessmentParams = { classId: string; assessmentId: string };

assessmentRouter.get<AssessmentParams>("/:assessmentId", async (req, res) => {
  const id = valid(idSchema, req.params.assessmentId, "Invalid assessment ID");
  const data = await inClass(
    req.params.classId,
    req.authUser!,
    false,
    async (tx, classId) => {
      const assessment = await tx.assessment.findUnique({
        where: { id, classId },
      });
      if (!assessment) throw new HttpError(404, "Assessment not found");
      return assessment;
    },
  );
  res.json({ success: true, data });
});

assessmentRouter.patch<AssessmentParams>("/:assessmentId", async (req, res) => {
  const id = valid(idSchema, req.params.assessmentId, "Invalid assessment ID");
  const body = valid(changes, req.body, "Invalid assessment update");
  const data = await inClass(
    req.params.classId,
    req.authUser!,
    true,
    async (tx, classId) => {
      await lockAssessment(tx, classId, id);
      if (body.maxScore !== undefined) {
        const grade = await tx.grade.findFirst({
          where: { assessmentId: id, score: { gt: body.maxScore } },
          select: { id: true },
        });
        if (grade)
          throw new HttpError(409, "Maximum score is below an existing grade");
      }
      return tx.assessment.update({ where: { id, classId }, data: body });
    },
  );
  res.json({ success: true, data });
});

assessmentRouter.delete<AssessmentParams>(
  "/:assessmentId",
  async (req, res) => {
    const id = valid(
      idSchema,
      req.params.assessmentId,
      "Invalid assessment ID",
    );
    await inClass(
      req.params.classId,
      req.authUser!,
      true,
      async (tx, classId) => {
        await lockAssessment(tx, classId, id);
        const grade = await tx.grade.findFirst({
          where: { assessmentId: id },
          select: { id: true },
        });
        if (grade) throw new HttpError(409, "Assessment has existing grades");
        await tx.assessment.delete({ where: { id, classId } });
      },
    );
    res.json({ success: true, data: null });
  },
);

const gradeEdits = z.strictObject({
  edits: z
    .array(
      z.strictObject({
        assessmentId: idSchema,
        enrollmentId: idSchema,
        score: z.number().min(0).max(999999.99).refine(hasScorePrecision),
      }),
    )
    .min(1)
    .max(100)
    .refine(
      (edits) =>
        new Set(
          edits.map(
            ({ assessmentId, enrollmentId }) =>
              `${assessmentId}:${enrollmentId}`,
          ),
        ).size === edits.length,
    ),
});

const assessmentOrder = [{ createdAt: "asc" }, { id: "asc" }] as const;

gradebookRouter.get<{ classId: string }>("/", async (req, res) => {
  const data = await inClass(
    req.params.classId,
    req.authUser!,
    false,
    async (tx, classId) => {
      const assessments = await tx.assessment.findMany({
        where: { classId },
        orderBy: [...assessmentOrder],
        select: { id: true, title: true, maxScore: true, weight: true },
      });
      const enrollments = await tx.enrollment.findMany({
        where: { classId },
        orderBy: [{ student: { fullName: "asc" } }, { id: "asc" }],
        select: {
          id: true,
          status: true,
          student: {
            select: { fullName: true, studentCode: true, archivedAt: true },
          },
          grades: {
            where: { assessmentId: { in: assessments.map(({ id }) => id) } },
            select: { assessmentId: true, score: true },
          },
        },
      });
      const equalWeights = assessments.every(({ weight }) => weight === null);
      const weightMode = equalWeights
        ? "equal"
        : assessments.every(({ weight }) => weight?.gt(0))
          ? "weighted"
          : "incomplete";
      const columns = new Map(assessments.map((column) => [column.id, column]));
      return {
        assessments,
        weightMode,
        enrollments: enrollments.map((enrollment) => {
          let total = new Prisma.Decimal(0);
          let weightTotal = new Prisma.Decimal(0);
          if (weightMode !== "incomplete") {
            for (const grade of enrollment.grades) {
              const column = columns.get(grade.assessmentId)!;
              const weight = column.weight ?? 1;
              total = total.plus(
                new Prisma.Decimal(grade.score)
                  .times(weight)
                  .div(column.maxScore),
              );
              weightTotal = weightTotal.plus(weight);
            }
          }
          return {
            ...enrollment,
            average: weightTotal.isZero()
              ? null
              : total
                  .times(10)
                  .div(weightTotal)
                  .toFixed(2, Prisma.Decimal.ROUND_HALF_UP),
          };
        }),
      };
    },
  );
  res.json({ success: true, data });
});

gradebookRouter.put<{ classId: string }>("/grades", async (req, res) => {
  const { edits } = valid(gradeEdits, req.body, "Invalid grade edits");
  const data = await inClass(
    req.params.classId,
    req.authUser!,
    true,
    async (tx, classId) => {
      const assessmentIds = [
        ...new Set(edits.map((edit) => edit.assessmentId)),
      ];
      const enrollmentIds = [
        ...new Set(edits.map((edit) => edit.enrollmentId)),
      ];
      // Lock in ID order to serialize overlapping saves and max-score edits.
      const assessments = await tx.$queryRaw<
        { id: string; maxScore: Prisma.Decimal }[]
      >`
      SELECT "id", "maxScore" FROM "Assessment"
      WHERE "classId" = ${classId} AND "id" IN (${Prisma.join(assessmentIds)})
      ORDER BY "id" FOR UPDATE
    `;
      if (assessments.length !== assessmentIds.length) {
        throw new HttpError(404, "Assessment not found");
      }
      const enrollments = await tx.$queryRaw<
        {
          id: string;
          status: string;
          archivedAt: Date | null;
        }[]
      >`
      SELECT e."id", e."status", s."archivedAt"
      FROM "Enrollment" e JOIN "Student" s ON s."id" = e."studentId"
      WHERE e."classId" = ${classId} AND e."id" IN (${Prisma.join(enrollmentIds)})
      ORDER BY e."id" FOR SHARE OF e, s
    `;
      if (enrollments.length !== enrollmentIds.length) {
        throw new HttpError(404, "Enrollment not found");
      }
      if (
        enrollments.some((row) => row.status !== "ACTIVE" || row.archivedAt)
      ) {
        throw new HttpError(
          409,
          "Grades can only be edited for active enrollments and students",
        );
      }
      const limits = new Map(
        assessments.map(({ id, maxScore }) => [id, maxScore]),
      );
      if (
        edits.some(({ assessmentId, score }) =>
          limits.get(assessmentId)!.lt(score),
        )
      ) {
        throw new HttpError(400, "Score exceeds the assessment maximum");
      }
      const grades = [];
      for (const { enrollmentId, assessmentId, score } of edits) {
        grades.push(
          await tx.grade.upsert({
            where: {
              enrollmentId_assessmentId: { enrollmentId, assessmentId },
            },
            create: { enrollmentId, assessmentId, score },
            update: { score },
            select: { enrollmentId: true, assessmentId: true, score: true },
          }),
        );
      }
      return grades;
    },
  );
  res.json({ success: true, data });
});
