import type { Prisma } from "../../generated/prisma/client.js";
import { getPrisma } from "../lib/prisma.js";

export const activitySelection = {
  id: true,
  kind: true,
  entityType: true,
  action: true,
  entityId: true,
  entityName: true,
  relatedName: true,
  actorId: true,
  actorName: true,
  occurredAt: true,
  changes: true,
} satisfies Prisma.SystemActivitySelect;

export async function listSystemActivity(filters: {
  page: number;
  actor?: string;
  entityType?: string;
  action?: string;
  from?: string;
  to?: string;
}) {
  const limit = 25;
  const where: Prisma.SystemActivityWhereInput = {
    ...(filters.actor && {
      actorName: { contains: filters.actor, mode: "insensitive" },
    }),
    ...(filters.entityType && { entityType: filters.entityType }),
    ...(filters.action && { action: filters.action }),
    ...(filters.from || filters.to
      ? {
          occurredAt: {
            ...(filters.from && {
              gte: new Date(filters.from + "T00:00:00+07:00"),
            }),
            ...(filters.to && {
              lt: new Date(
                +new Date(filters.to + "T00:00:00+07:00") + 86_400_000,
              ),
            }),
          },
        }
      : {}),
  };
  const items = await getPrisma().systemActivity.findMany({
    where,
    select: activitySelection,
    orderBy: [{ occurredAt: "desc" }, { id: "desc" }],
    skip: (filters.page - 1) * limit,
    take: limit + 1,
  });
  return { items: items.slice(0, limit), hasNext: items.length > limit };
}
