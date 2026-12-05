import { getPrisma } from "../lib/prisma.js";
import type { AuthUser } from "../middleware/require-auth.js";
import { dashboardClassScope } from "./dashboard.js";

const day = 86_400_000;
const maxPerKind = 5;

export async function getDashboardNotifications(
  user: AuthUser,
  now = new Date(),
) {
  const classScope = dashboardClassScope(user);
  const db = getPrisma();
  const session = {
    class: classScope,
    status: "SCHEDULED",
  } as const;
  const select = {
    id: true,
    startsAt: true,
    endsAt: true,
    class: { select: { name: true } },
  } as const;

  return db.$transaction(async (tx) => {
    const upcoming = await tx.classSession.findMany({
      where: {
        ...session,
        startsAt: { lte: new Date(+now + day) },
        endsAt: { gt: now },
      },
      orderBy: [{ startsAt: "asc" }, { id: "asc" }],
      take: maxPerKind,
      select,
    });
    const overdue = await tx.classSession.findMany({
      where: {
        ...session,
        endsAt: { lte: now, gte: new Date(+now - 7 * day) },
      },
      orderBy: [{ endsAt: "desc" }, { id: "asc" }],
      take: maxPerKind,
      select,
    });
    const reminders = (
      sessions: typeof upcoming,
      kind: "UPCOMING" | "OVERDUE",
    ) =>
      sessions.map((item) => ({
        id: [
          kind,
          item.id,
          item.startsAt.toISOString(),
          item.endsAt.toISOString(),
        ].join(":"),
        kind,
        className: item.class.name,
        at: kind === "UPCOMING" ? item.startsAt : item.endsAt,
      }));
    const sessions = [
      ...reminders(overdue, "OVERDUE"),
      ...reminders(upcoming, "UPCOMING"),
    ];
    if (user.role !== "ADMIN") return sessions;

    const pending = await tx.user.aggregate({
      where: { registrationStatus: "PENDING" },
      _count: { id: true },
      _max: { createdAt: true },
    });
    const count = pending._count.id;
    const at = pending._max.createdAt;
    if (!count || !at) return sessions;
    return [
      {
        id: `REGISTRATION:${at.toISOString()}:${count}`,
        kind: "REGISTRATION" as const,
        count,
        at,
      },
      ...sessions,
    ];
  });
}
