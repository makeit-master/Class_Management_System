import type { Prisma } from "../../generated/prisma/client.js";
import { HttpError } from "../utils/http-error.js";
import { findSessionConflict } from "./session-conflict.js";

function normalizeRoom(room: string | null): string {
  return (room ?? "").trim().toLocaleLowerCase("en-US");
}

type RecurringConflictInput = {
  classId: string;
  teacherId: string;
  classRoom: string | null;
  dayOfWeek: number;
  startTime: string;
  endTime: string;
  room: string | null;
  excludeId?: string;
  excludeClassId?: string;
};

// Reject overlapping recurring schedules.
// Times are canonical HH:mm strings and therefore sortable.
export async function ensureNoRecurringScheduleConflict(
  tx: Prisma.TransactionClient,
  input: RecurringConflictInput,
): Promise<void> {
  const candidates = await tx.schedule.findMany({
    where: {
      ...(input.excludeClassId
        ? { classId: { not: input.excludeClassId } }
        : {}),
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

export function mapScheduleWriteConflict(error: unknown): unknown {
  if (error && typeof error === "object" && "code" in error) {
    const rawSerializationFailure =
      error.code === "P2010" &&
      "meta" in error &&
      error.meta !== null &&
      typeof error.meta === "object" &&
      "code" in error.meta &&
      error.meta.code === "40001";

    if (error.code === "P2034" || rawSerializationFailure) {
      return new HttpError(409, "Concurrent schedule change. Please retry.");
    }
  }
  return error;
}

type ClassAssignment = {
  classId: string;
  teacherId: string;
  room: string | null;
  restoring?: boolean;
};

export async function ensureClassScheduleIntegrity(
  tx: Prisma.TransactionClient,
  { classId, teacherId, room, restoring }: ClassAssignment,
): Promise<void> {
  const now = new Date();
  const [schedules, sessions] = await Promise.all([
    tx.schedule.findMany({
      where: { classId, isActive: true },
      select: { dayOfWeek: true, startTime: true, endTime: true, room: true },
      orderBy: [{ dayOfWeek: "asc" }, { startTime: "asc" }],
    }),
    tx.classSession.findMany({
      where: { classId, endsAt: { gt: now }, status: { not: "CANCELLED" } },
      select: {
        startsAt: true,
        endsAt: true,
        schedule: { select: { room: true } },
      },
      orderBy: { startsAt: "asc" },
    }),
  ]);

  // Restore makes the class visible to conflict checks again. Check its
  // own rows separately because the external queries exclude the target.
  if (
    restoring &&
    schedules.some((schedule, index) => {
      const next = schedules[index + 1];
      return (
        next?.dayOfWeek === schedule.dayOfWeek &&
        next.startTime < schedule.endTime
      );
    })
  ) {
    throw new HttpError(409, "Recurring schedules overlap within this class.");
  }

  if (
    restoring &&
    sessions.some((session, index) => {
      const next = sessions[index + 1];
      return next && next.startsAt < session.endsAt;
    })
  ) {
    throw new HttpError(409, "Ongoing or upcoming sessions overlap within this class.");
  }

  for (const schedule of schedules) {
    await ensureNoRecurringScheduleConflict(tx, {
      ...schedule,
      classId,
      teacherId,
      classRoom: room,
      excludeClassId: classId,
    });
  }

  for (const session of sessions) {
    const conflict = await findSessionConflict(tx, {
      classId,
      teacherId,
      room: session.schedule?.room ?? room,
      startsAt: session.startsAt,
      endsAt: session.endsAt,
      excludeClassId: classId,
    });
    if (conflict) {
      throw new HttpError(
        409,
        "An ongoing or upcoming session overlaps another class, teacher, or room.",
      );
    }
  }
}
