import { Router } from "express";
import { z } from "zod";

import { getPrisma } from "../lib/prisma.js";
import { requireAuth } from "../middleware/require-auth.js";
import { HttpError } from "../utils/http-error.js";

export const calendarRouter = Router();

// Prisma pagination uses signed 32-bit offsets. Reject repeated query values too.
const positiveInteger = (maximum: number, fallback: number) =>
  z
    .string()
    .regex(/^[1-9]\d*$/)
    .pipe(z.coerce.number<string>().int().max(maximum))
    .default(fallback);

const calendarQuerySchema = z
  .object({
    from: z.iso.datetime({ offset: true }),
    to: z.iso.datetime({ offset: true }),
    classId: z.uuid().optional(),
    page: positiveInteger(2_147_483_647, 1),
    limit: positiveInteger(200, 100),
  })
  .strict()
  .refine(
    ({ page, limit }) => (page - 1) * limit <= 2_147_483_647,
    "Pagination offset is too large.",
  );

calendarRouter.get(
  "/calendar/sessions",
  requireAuth,
  async (req, res, next) => {
    try {
      const parsed = calendarQuerySchema.safeParse(req.query);

      if (!parsed.success) {
        throw new HttpError(400, "Invalid calendar query parameters.");
      }

      const { from, to, classId, page, limit } = parsed.data;
      const start = new Date(from);
      const end = new Date(to);

      if (start >= end) {
        throw new HttpError(400, "from must be earlier than to.");
      }

      const maximumRange = 45 * 24 * 60 * 60 * 1000;

      if (end.getTime() - start.getTime() > maximumRange) {
        throw new HttpError(400, "Calendar range cannot exceed 45 days.");
      }

      const user = req.authUser!;

      if (user.role === "TEACHER" && !user.teacherId) {
        throw new HttpError(403, "Teacher profile required.");
      }

      const prisma = getPrisma();

      // Half-open interval [from, to): touching boundaries do not overlap.
      // Offset-bearing timestamps are compared as UTC instants.
      const where = {
        ...(classId ? { classId } : {}),
        startsAt: { lt: end },
        endsAt: { gt: start },
        class: {
          archivedAt: null,
          ...(user.role === "TEACHER" ? { teacherId: user.teacherId! } : {}),
        },
      };

      const [items, total] = await Promise.all([
        prisma.classSession.findMany({
          where,
          orderBy: [{ startsAt: "asc" }, { id: "asc" }],
          skip: (page - 1) * limit,
          take: limit,
          select: {
            id: true,
            classId: true,
            scheduleId: true,
            startsAt: true,
            endsAt: true,
            status: true,
            class: {
              select: {
                id: true,
                name: true,
                subject: true,
                room: true,
              },
            },
            schedule: {
              select: {
                room: true,
              },
            },
          },
        }),
        prisma.classSession.count({ where }),
      ]);

      res.json({
        success: true,
        data: {
          items: items.map(({ schedule, ...session }) => ({
            ...session,
            room: schedule?.room ?? session.class.room,
          })),
          pagination: {
            page,
            limit,
            total,
            totalPages: Math.ceil(total / limit),
          },
        },
      });
    } catch (error) {
      next(error);
    }
  },
);
