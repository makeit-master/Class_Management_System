import { Router } from "express";
import { z } from "zod";

import { Prisma } from "../../generated/prisma/client.js";
import { getPrisma } from "../lib/prisma.js";
import { requireAuth, type AuthUser } from "../middleware/require-auth.js";
import { HttpError } from "../utils/http-error.js";

export const assessmentRouter = Router({ mergeParams: true });
assessmentRouter.use(requireAuth);

const idSchema = z.uuid();
const fields = z.strictObject({
  title: z.string().trim().min(1).max(120),
  maxScore: z.number().positive().max(999999.99).refine(
    (value) => new Prisma.Decimal(value).decimalPlaces() <= 2,
  ),
});
const changes = fields.partial().refine((value) => Object.keys(value).length > 0);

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

  return getPrisma().$transaction(async (tx) => {
    // Serialize with class archive and teacher reassignment before checking scope.
    const [row] = await tx.$queryRaw<{ teacherId: string; archivedAt: Date | null }[]>`
      SELECT "teacherId", "archivedAt" FROM "Class"
      WHERE "id" = ${classId} FOR SHARE
    `;
    if (!row || (user.role === "TEACHER" && row.teacherId !== user.teacherId)) {
      throw new HttpError(404, "Class not found");
    }
    if (row.archivedAt) {
      if (write) throw new HttpError(409, "Archived classes cannot be updated");
      throw new HttpError(404, "Class not found");
    }
    return run(tx, classId);
  });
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
  const data = await inClass(req.params.classId, req.authUser!, false, (tx, classId) =>
    tx.assessment.findMany({
      where: { classId },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    }),
  );
  res.json({ success: true, data });
});

assessmentRouter.post<{ classId: string }>("/", async (req, res) => {
  const body = valid(fields, req.body, "Invalid assessment information");
  const data = await inClass(req.params.classId, req.authUser!, true, (tx, classId) =>
    tx.assessment.create({ data: { classId, ...body } }),
  );
  res.status(201).json({ success: true, data });
});

type AssessmentParams = { classId: string; assessmentId: string };

assessmentRouter.get<AssessmentParams>("/:assessmentId", async (req, res) => {
  const id = valid(idSchema, req.params.assessmentId, "Invalid assessment ID");
  const data = await inClass(req.params.classId, req.authUser!, false, async (tx, classId) => {
    const assessment = await tx.assessment.findUnique({ where: { id, classId } });
    if (!assessment) throw new HttpError(404, "Assessment not found");
    return assessment;
  });
  res.json({ success: true, data });
});

assessmentRouter.patch<AssessmentParams>("/:assessmentId", async (req, res) => {
  const id = valid(idSchema, req.params.assessmentId, "Invalid assessment ID");
  const body = valid(changes, req.body, "Invalid assessment update");
  const data = await inClass(req.params.classId, req.authUser!, true, async (tx, classId) => {
    await lockAssessment(tx, classId, id);
    if (body.maxScore !== undefined) {
      const grade = await tx.grade.findFirst({
        where: { assessmentId: id, score: { gt: body.maxScore } },
        select: { id: true },
      });
      if (grade) throw new HttpError(409, "Maximum score is below an existing grade");
    }
    return tx.assessment.update({ where: { id, classId }, data: body });
  });
  res.json({ success: true, data });
});

assessmentRouter.delete<AssessmentParams>("/:assessmentId", async (req, res) => {
  const id = valid(idSchema, req.params.assessmentId, "Invalid assessment ID");
  await inClass(req.params.classId, req.authUser!, true, async (tx, classId) => {
    await lockAssessment(tx, classId, id);
    const grade = await tx.grade.findFirst({
      where: { assessmentId: id },
      select: { id: true },
    });
    if (grade) throw new HttpError(409, "Assessment has existing grades");
    await tx.assessment.delete({ where: { id, classId } });
  });
  res.json({ success: true, data: null });
});
