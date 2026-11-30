import { z } from "zod";

import type { Prisma } from "../../generated/prisma/client.js";
import { getPrisma } from "../lib/prisma.js";
import type { AuthUser } from "../middleware/require-auth.js";
import { HttpError } from "./http-error.js";

const idSchema = z.uuid();

export function valid<T>(
  schema: z.ZodType<T>,
  input: unknown,
  message: string,
): T {
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw new HttpError(400, message);
  return parsed.data;
}

export async function inClass<T>(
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
