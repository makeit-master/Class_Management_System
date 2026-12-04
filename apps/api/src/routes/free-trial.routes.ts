import { Router } from "express";
import { z } from "zod";

import { requireAuth, requireRole } from "../middleware/require-auth.js";
import {
  designateFreeTrial,
  listClassFreeTrials,
  listEnrollmentFreeTrials,
  revokeFreeTrial,
} from "../services/free-trial.js";
import { HttpError } from "../utils/http-error.js";
import { valid } from "../utils/grade-class-scope.js";

export const freeTrialRouter = Router();
freeTrialRouter.use(requireAuth);

const uuidSchema = z.uuid();
const reasonSchema = z.string().trim().min(1).max(500);

const listClassQuerySchema = z
  .object({
    enrollmentId: uuidSchema.optional(),
    status: z.enum(["ALL", "ACTIVE", "REVOKED"]).default("ALL"),
  })
  .strict();

const designateBodySchema = z
  .object({
    sessionId: uuidSchema,
    reason: reasonSchema,
    isOverride: z.boolean().default(false),
  })
  .strict();

const revokeBodySchema = z
  .object({
    revocationReason: reasonSchema,
  })
  .strict();

function mapPrismaConflict(error: unknown): never {
  if (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error.code === "P2002" || error.code === "P2034")
  ) {
    throw new HttpError(
      409,
      "Free trial state changed concurrently. Please retry.",
    );
  }
  throw error;
}

freeTrialRouter.get(
  "/classes/:classId/free-trials",
  requireRole("ADMIN", "TEACHER"),
  async (req, res) => {
    const classId = valid(uuidSchema, req.params.classId, "Invalid class ID");
    const query = valid(
      listClassQuerySchema,
      req.query,
      "Invalid free trial query parameters",
    );
    const data = await listClassFreeTrials(classId, req.authUser!, query);
    res.json({ success: true, data });
  },
);

freeTrialRouter.get(
  "/enrollments/:enrollmentId/free-trials",
  requireRole("ADMIN", "TEACHER"),
  async (req, res) => {
    const enrollmentId = valid(
      uuidSchema,
      req.params.enrollmentId,
      "Invalid enrollment ID",
    );
    const data = await listEnrollmentFreeTrials(enrollmentId, req.authUser!);
    res.json({ success: true, data });
  },
);

freeTrialRouter.post(
  "/enrollments/:enrollmentId/free-trials",
  requireRole("ADMIN"),
  async (req, res) => {
    const enrollmentId = valid(
      uuidSchema,
      req.params.enrollmentId,
      "Invalid enrollment ID",
    );
    const body = valid(
      designateBodySchema,
      req.body,
      "Invalid free trial designation payload",
    );

    try {
      const created = await designateFreeTrial({
        enrollmentId,
        sessionId: body.sessionId,
        reason: body.reason,
        isOverride: body.isOverride,
        actorId: req.authUser!.id,
      });
      res.status(201).json({ success: true, data: created });
    } catch (error) {
      mapPrismaConflict(error);
    }
  },
);

freeTrialRouter.post(
  "/free-trials/:id/revoke",
  requireRole("ADMIN"),
  async (req, res) => {
    const freeTrialId = valid(
      uuidSchema,
      req.params.id,
      "Invalid free trial ID",
    );
    const body = valid(
      revokeBodySchema,
      req.body,
      "Invalid free trial revocation payload",
    );

    try {
      const revoked = await revokeFreeTrial({
        freeTrialId,
        revocationReason: body.revocationReason,
        actorId: req.authUser!.id,
      });
      res.json({ success: true, data: revoked });
    } catch (error) {
      mapPrismaConflict(error);
    }
  },
);
