import type { Prisma } from "../../generated/prisma/client.js";

type ConflictInput = {
  classId: string;
  teacherId: string;
  room: string | null;
  startsAt: Date;
  endsAt: Date;
  excludeId?: string;
  excludeClassId?: string;
};

function normalizeRoom(room: string | null): string {
  return (room ?? "").trim().toLowerCase();
}

export async function findSessionConflict(
  tx: Prisma.TransactionClient,
  input: ConflictInput,
) {
  const candidates = await tx.classSession.findMany({
    where: {
      ...(input.excludeId ? { id: { not: input.excludeId } } : {}),

      ...(input.excludeClassId
        ? { classId: { not: input.excludeClassId } }
        : {}),
      status: { not: "CANCELLED" },

      startsAt: { lt: input.endsAt },
      endsAt: { gt: input.startsAt },

      class: { archivedAt: null },
    },

    select: {
      id: true,
      classId: true,

      class: {
        select: {
          teacherId: true,
          room: true,
        },
      },

      schedule: {
        select: { room: true },
      },
    },
  });

  const requestedRoom = normalizeRoom(input.room);

  return (
    candidates.find((item) => {
      const existingRoom = normalizeRoom(
        item.schedule?.room ?? item.class.room,
      );

      return (
        item.classId === input.classId ||
        item.class.teacherId === input.teacherId ||
        (requestedRoom !== "" && requestedRoom === existingRoom)
      );
    }) ?? null
  );
}
