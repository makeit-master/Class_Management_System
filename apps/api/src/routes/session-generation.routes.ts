import { Router } from "express";
import { z } from "zod";

import { getPrisma } from "../lib/prisma.js";
import { requireAuth, requireRole } from "../middleware/require-auth.js";
import { HttpError } from "../utils/http-error.js";
import { planSessions } from "../services/session-generation.js";

export const sessionGenerationRouter = Router();

const generationSchema = z
  .object({
    from: z.iso.date(),
    to: z.iso.date(),
    dryRun: z.boolean().default(true),
  })
  .strict();

sessionGenerationRouter.post(
  "/classes/:classId/sessions/generate",
  requireAuth,
  requireRole("ADMIN"),

  async (req, res, next) => {
    try {
      const id = z.uuid().safeParse(req.params.classId);
      const parsed = generationSchema.safeParse(req.body);

      if (!id.success || !parsed.success) {
        throw new HttpError(400, "Invalid generation data");
      }

      const classId = id.data;
      const { from, to, dryRun } = parsed.data;

      const start = new Date(`${from}T00:00:00+07:00`);
      const end = new Date(`${to}T00:00:00+07:00`);

      if (start > end) {
        throw new HttpError(400, "Invalid date range");
      }

      const endExclusive = new Date(end.getTime() + 86_400_000);

      if (endExclusive.getTime() - start.getTime() > 45 * 86_400_000) {
        throw new HttpError(400, "Maximum generation range is 45 days");
      }

      const result = await getPrisma().$transaction(
        async (tx) => {
          const targetClass = await tx.class.findFirst({
            where: {
              id: classId,
              archivedAt: null,
            },
            select: {
              id: true,
              teacherId: true,
              room: true,
              schedules: {
                where: {
                  isActive: true,
                },
              },
            },
          });

          if (!targetClass) {
            throw new HttpError(404, "Class not found");
          }

          if (targetClass.schedules.length === 0) {
            throw new HttpError(409, "Class has no active recurring schedules");
          }

          // Protect against invalid legacy schedule data.
          const timePattern = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

          for (const s of targetClass.schedules) {
            if (
              s.dayOfWeek < 1 ||
              s.dayOfWeek > 7 ||
              !timePattern.test(s.startTime) ||
              !timePattern.test(s.endTime) ||
              s.startTime >= s.endTime
            ) {
              throw new HttpError(409, "Class contains an invalid schedule");
            }
          }

          const existing = await tx.classSession.findMany({
            where: {
              startsAt: { lt: endExclusive },
              endsAt: { gt: start },
              class: { archivedAt: null },
            },
            select: {
              id: true,
              classId: true,
              startsAt: true,
              endsAt: true,
              status: true,
              schedule: {
                select: { room: true },
              },
              class: {
                select: {
                  teacherId: true,
                  room: true,
                },
              },
            },
          });

          const plan = planSessions({
            classId,
            teacherId: targetClass.teacherId,
            classRoom: targetClass.room,
            from,
            to,
            schedules: targetClass.schedules,

            existing: existing.map((session) => ({
              id: session.id,
              classId: session.classId,
              teacherId: session.class.teacherId,
              room: session.schedule?.room ?? session.class.room,
              startsAt: session.startsAt,
              endsAt: session.endsAt,
              status: session.status,
            })),
          });

          if (dryRun || plan.summary.conflicts > 0) {
            return { ...plan, created: 0 };
          }

          const rows = plan.items
            .filter((item) => item.action === "CREATE")
            .map((item) => ({
              classId: item.classId,
              scheduleId: item.scheduleId,
              startsAt: item.startsAt,
              endsAt: item.endsAt,
              status: "SCHEDULED" as const,
            }));

          const created = rows.length
            ? await tx.classSession.createMany({
                data: rows,
              })
            : { count: 0 };

          return {
            ...plan,
            created: created.count,
          };
        },
        { isolationLevel: "Serializable" },
      );

      if (!dryRun && result.summary.conflicts > 0) {
        res.status(409).json({
          success: false,
          error: {
            code: "SESSION_CONFLICT",
            message: "Resolve conflicts before generating sessions",
            details: result,
          },
        });

        return;
      }

      res.status(result.created > 0 ? 201 : 200).json({
        success: true,
        data: {
          classId,
          from,
          to,
          dryRun,
          ...result,
        },
      });
    } catch (error) {
      if (
        error &&
        typeof error === "object" &&
        "code" in error &&
        (error.code === "P2034" || error.code === "P2002")
      ) {
        next(new HttpError(409, "Concurrent session change. Please retry."));

        return;
      }

      next(error);
    }
  },
);
