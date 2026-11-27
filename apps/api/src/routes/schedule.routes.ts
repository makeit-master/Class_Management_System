import { Router } from "express";
import { z } from "zod";
import type { Prisma } from "../../generated/prisma/client.js";

import { getPrisma } from "../lib/prisma.js";
import { requireAuth, requireRole } from "../middleware/require-auth.js";
import { HttpError } from "../utils/http-error.js";

export const scheduleRouter = Router();
scheduleRouter.use(requireAuth);

const uuid = z.uuid();
const time = z
  .string()
  .regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/, "Time must use HH:mm format");

const scheduleFields = z
  .object({
    dayOfWeek: z.number().int().min(1).max(7),
    startTime: time,
    endTime: time,
    room: z.string().trim().min(1).max(80).nullable().optional(),
  })
  .strict();

const createSchema = scheduleFields.refine(
  (value) => value.startTime < value.endTime,
  { message: "End time must be after start time" },
);

const updateSchema = scheduleFields
  .partial()
  .refine((value) => Object.keys(value).length > 0, {
    message: "Provide at least one field",
  });

const scheduleSelect = {
  id: true,
  classId: true,
  dayOfWeek: true,
  startTime: true,
  endTime: true,
  room: true,
  isActive: true,
} as const;

function parseId(value: unknown): string {
  const parsed = uuid.safeParse(value);
  if (!parsed.success) {
    throw new HttpError(400, "Invalid ID");
  }
  return parsed.data;
}

function normalizeRoom(room: string | null): string {
  return (room ?? "").trim().toLocaleLowerCase("en-US");
}

type ConflictInput = {
  classId: string;
  teacherId: string;
  classRoom: string | null;
  dayOfWeek: number;
  startTime: string;
  endTime: string;
  room: string | null;
  excludeId?: string;
};

// Reject overlapping recurring schedules.
// Times are canonical HH:mm strings and therefore sortable.
async function ensureNoConflict(
  tx: Prisma.TransactionClient,
  input: ConflictInput,
): Promise<void> {
  const candidates = await tx.schedule.findMany({
    where: {
      isActive: true,
      dayOfWeek: input.dayOfWeek,
      startTime: { lt: input.endTime },
      endTime: { gt: input.startTime },
      class: { archivedAt: null },
    },
    select: {
      id: true,
      classId: true,
      room: true,
      class: {
        select: {
          teacherId: true,
          room: true,
        },
      },
    },
  });

  const requestedRoom = normalizeRoom(input.room ?? input.classRoom);

  const conflict = candidates.some((candidate) => {
    if (candidate.id === input.excludeId) return false;

    const existingRoom = normalizeRoom(candidate.room ?? candidate.class.room);

    return (
      candidate.classId === input.classId ||
      candidate.class.teacherId === input.teacherId ||
      (requestedRoom.length > 0 && requestedRoom === existingRoom)
    );
  });

  if (conflict) {
    throw new HttpError(
      409,
      "Recurring schedule overlaps another class, teacher, or room.",
    );
  }
}

function mapDatabaseError(error: unknown): unknown {
  if (error && typeof error === "object" && "code" in error) {
    if (error.code === "P2034") {
      return new HttpError(409, "Concurrent schedule change. Please retry.");
    }

    if (error.code === "P2003") {
      return new HttpError(409, "Schedule is referenced by another record.");
    }

    if (error.code === "P2025") {
      return new HttpError(404, "Schedule not found");
    }
  }

  return error;
}

// GET /api/classes/:classId/schedules
scheduleRouter.get("/classes/:classId/schedules", async (req, res, next) => {
  try {
    const classId = parseId(req.params.classId);
    const user = req.authUser!;

    if (user.role === "TEACHER" && !user.teacherId) {
      throw new HttpError(403, "Teacher profile required");
    }

    const db = getPrisma();

    const targetClass = await db.class.findFirst({
      where: {
        id: classId,
        archivedAt: null,
        ...(user.role === "TEACHER" ? { teacherId: user.teacherId! } : {}),
      },
      select: { id: true },
    });

    if (!targetClass) {
      throw new HttpError(404, "Class not found");
    }

    const items = await db.schedule.findMany({
      where: { classId },
      select: scheduleSelect,
      orderBy: [{ dayOfWeek: "asc" }, { startTime: "asc" }],
    });

    res.json({
      success: true,
      data: { items, total: items.length },
    });
  } catch (error) {
    next(error);
  }
});

// GET /api/schedules/:id
scheduleRouter.get("/schedules/:id", async (req, res, next) => {
  try {
    const id = parseId(req.params.id);
    const user = req.authUser!;

    if (user.role === "TEACHER" && !user.teacherId) {
      throw new HttpError(403, "Teacher profile required");
    }

    const item = await getPrisma().schedule.findFirst({
      where: {
        id,
        class: {
          archivedAt: null,
          ...(user.role === "TEACHER" ? { teacherId: user.teacherId! } : {}),
        },
      },
      select: scheduleSelect,
    });

    if (!item) {
      throw new HttpError(404, "Schedule not found");
    }

    res.json({ success: true, data: item });
  } catch (error) {
    next(error);
  }
});

// POST /api/classes/:classId/schedules
scheduleRouter.post(
  "/classes/:classId/schedules",
  requireRole("ADMIN"),
  async (req, res, next) => {
    try {
      const classId = parseId(req.params.classId);
      const parsed = createSchema.safeParse(req.body);

      if (!parsed.success) {
        throw new HttpError(400, "Invalid schedule data");
      }

      const input = parsed.data;

      const created = await getPrisma().$transaction(
        async (tx) => {
          const targetClass = await tx.class.findFirst({
            where: { id: classId, archivedAt: null },
            select: {
              teacherId: true,
              room: true,
            },
          });

          if (!targetClass) {
            throw new HttpError(404, "Class not found");
          }

          await ensureNoConflict(tx, {
            classId,
            teacherId: targetClass.teacherId,
            classRoom: targetClass.room,
            dayOfWeek: input.dayOfWeek,
            startTime: input.startTime,
            endTime: input.endTime,
            room: input.room ?? null,
          });

          return tx.schedule.create({
            data: {
              classId,
              dayOfWeek: input.dayOfWeek,
              startTime: input.startTime,
              endTime: input.endTime,
              room: input.room ?? null,
              isActive: true,
            },
            select: scheduleSelect,
          });
        },
        { isolationLevel: "Serializable" },
      );

      res.status(201).json({
        success: true,
        data: created,
      });
    } catch (error) {
      next(mapDatabaseError(error));
    }
  },
);

// PATCH /api/schedules/:id
scheduleRouter.patch(
  "/schedules/:id",
  requireRole("ADMIN"),
  async (req, res, next) => {
    try {
      const id = parseId(req.params.id);
      const parsed = updateSchema.safeParse(req.body);

      if (!parsed.success) {
        throw new HttpError(400, "Invalid schedule update");
      }

      const changes = parsed.data;

      const updated = await getPrisma().$transaction(
        async (tx) => {
          const existing = await tx.schedule.findUnique({
            where: { id },
            select: {
              ...scheduleSelect,
              class: {
                select: {
                  teacherId: true,
                  room: true,
                  archivedAt: true,
                },
              },
            },
          });

          if (!existing || existing.class.archivedAt !== null) {
            throw new HttpError(404, "Schedule not found");
          }

          // Do not alter templates tied to historical sessions.
          const linkedSessions = await tx.classSession.count({
            where: { scheduleId: id },
          });

          if (linkedSessions > 0) {
            throw new HttpError(
              409,
              "Schedule has linked sessions and cannot be edited.",
            );
          }

          const merged = {
            dayOfWeek: changes.dayOfWeek ?? existing.dayOfWeek,
            startTime: changes.startTime ?? existing.startTime,
            endTime: changes.endTime ?? existing.endTime,
            room: changes.room === undefined ? existing.room : changes.room,
          };

          if (merged.startTime >= merged.endTime) {
            throw new HttpError(400, "End time must be after start time");
          }

          if (existing.isActive) {
            await ensureNoConflict(tx, {
              classId: existing.classId,
              teacherId: existing.class.teacherId,
              classRoom: existing.class.room,
              ...merged,
              excludeId: id,
            });
          }

          return tx.schedule.update({
            where: { id },
            data: changes,
            select: scheduleSelect,
          });
        },
        { isolationLevel: "Serializable" },
      );

      res.json({ success: true, data: updated });
    } catch (error) {
      next(mapDatabaseError(error));
    }
  },
);

// DELETE /api/schedules/:id
scheduleRouter.delete(
  "/schedules/:id",
  requireRole("ADMIN"),
  async (req, res, next) => {
    try {
      const id = parseId(req.params.id);

      await getPrisma().$transaction(
        async (tx) => {
          const existing = await tx.schedule.findUnique({
            where: { id },
            select: {
              id: true,
              class: {
                select: { archivedAt: true },
              },
            },
          });

          if (!existing || existing.class.archivedAt !== null) {
            throw new HttpError(404, "Schedule not found");
          }

          const linkedSessions = await tx.classSession.count({
            where: { scheduleId: id },
          });

          if (linkedSessions > 0) {
            throw new HttpError(
              409,
              "Schedule has linked sessions and cannot be deleted.",
            );
          }

          await tx.schedule.delete({ where: { id } });
        },
        { isolationLevel: "Serializable" },
      );

      res.status(204).end();
    } catch (error) {
      next(mapDatabaseError(error));
    }
  },
);

const lifecycleSchema = z
  .object({
    isActive: z.boolean(),
  })
  .strict();

scheduleRouter.patch(
  "/schedules/:id/status",
  requireRole("ADMIN"),
  async (req, res, next) => {
    try {
      const id = parseId(req.params.id);
      const parsed = lifecycleSchema.safeParse(req.body);

      if (!parsed.success) {
        throw new HttpError(400, "Invalid schedule status");
      }

      const { isActive } = parsed.data;

      const updated = await getPrisma().$transaction(
        async (tx) => {
          const existing = await tx.schedule.findUnique({
            where: { id },
            select: {
              ...scheduleSelect,
              class: {
                select: {
                  teacherId: true,
                  room: true,
                  archivedAt: true,
                },
              },
            },
          });

          if (!existing || existing.class.archivedAt !== null) {
            throw new HttpError(404, "Schedule not found");
          }

          // Idempotent request.
          if (existing.isActive === isActive) {
            return tx.schedule.findUniqueOrThrow({
              where: { id },
              select: scheduleSelect,
            });
          }

          // Check conflicts before reactivation.
          if (isActive) {
            await ensureNoConflict(tx, {
              classId: existing.classId,
              teacherId: existing.class.teacherId,
              classRoom: existing.class.room,
              dayOfWeek: existing.dayOfWeek,
              startTime: existing.startTime,
              endTime: existing.endTime,
              room: existing.room,
              excludeId: id,
            });
          }

          return tx.schedule.update({
            where: { id },
            data: { isActive },
            select: scheduleSelect,
          });
        },
        { isolationLevel: "Serializable" },
      );

      res.json({
        success: true,
        data: updated,
      });
    } catch (error) {
      next(mapDatabaseError(error));
    }
  },
);
