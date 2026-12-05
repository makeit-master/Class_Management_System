import { Prisma } from "../../generated/prisma/client.js";
import { getPrisma } from "../lib/prisma.js";
import type { AuthUser } from "../middleware/require-auth.js";
import { HttpError } from "../utils/http-error.js";

const day = 86_400_000;
const vietnamOffset = 7 * 3_600_000;
const limit = 5;

export function dashboardWeek(now: Date, period: "this-week" | "last-week") {
  const local = new Date(now.getTime() + vietnamOffset);
  const fromLocal =
    Date.UTC(
      local.getUTCFullYear(),
      local.getUTCMonth(),
      local.getUTCDate() - ((local.getUTCDay() + 6) % 7),
    ) - (period === "last-week" ? 7 * day : 0);
  const from = new Date(fromLocal - vietnamOffset);
  const to = new Date(+from + 7 * day);
  const dates = Array.from({ length: 7 }, (_, i) =>
    new Date(fromLocal + i * day).toISOString().slice(0, 10),
  );
  return { from, to, dates };
}

export function dashboardClassScope(user: AuthUser) {
  if (user.role === "TEACHER" && !user.teacherId)
    throw new HttpError(403, "Teacher profile required.");
  return {
    archivedAt: null,
    ...(user.role === "TEACHER" ? { teacherId: user.teacherId! } : {}),
  } satisfies Prisma.ClassWhereInput;
}

export async function getDashboard(
  user: AuthUser,
  period: "this-week" | "last-week",
  now = new Date(),
) {
  const classScope = dashboardClassScope(user);
  const teacherId = classScope.teacherId;
  const teacherFilter = teacherId
    ? Prisma.sql`AND c."teacherId" = ${teacherId}`
    : Prisma.empty;
  const { from, to, dates } = dashboardWeek(now, period);
  const comparisonFrom = new Date(+from - 7 * day);
  const comparison =
    user.role === "ADMIN" ? dashboardWeek(from, "last-week") : null;
  return getPrisma().$transaction(
    async (tx) => {
      const teacherProfile = teacherId
        ? await tx.teacher.findUnique({
            where: { id: teacherId, userId: user.id },
            select: {
              employeeCode: true,
              subject: true,
              user: { select: { fullName: true, email: true, isActive: true } },
            },
          })
        : null;
      const students = await tx.student.count({
        where: {
          archivedAt: null,
          ...(teacherId
            ? { enrollments: { some: { class: classScope, status: "ACTIVE" } } }
            : {}),
        },
      });
      const classes = await tx.class.count({ where: classScope });
      const teachers = teacherId
        ? null
        : await tx.teacher.count({
            where: {
              user: {
                isActive: true,
                role: "TEACHER",
                registrationStatus: "APPROVED",
              },
            },
          });
      const daily = await tx.$queryRaw<
        { date: string; present: number; marked: number }[]
      >`
      SELECT to_char(s."startsAt" + interval '7 hours','YYYY-MM-DD') AS date,
        count(*) FILTER (WHERE a.status = 'PRESENT')::int AS present,
        count(*)::int AS marked
      FROM "ClassSession" s JOIN "Class" c ON c.id=s."classId"
      JOIN "Attendance" a ON a."sessionId"=s.id
      JOIN "Enrollment" e ON e.id=a."enrollmentId" AND e."classId"=c.id
      WHERE c."archivedAt" IS NULL ${teacherFilter} AND s.status='COMPLETED'
        AND s."startsAt" >= (${(comparison ? comparisonFrom : from).toISOString()}::timestamptz AT TIME ZONE 'UTC') AND s."startsAt" < (${to.toISOString()}::timestamptz AT TIME ZONE 'UTC')
      GROUP BY 1 ORDER BY 1
    `;
      const byDate = new Map(daily.map((row) => [row.date, row]));
      const attendanceFor = (week: string[]) =>
        week.map((date) => byDate.get(date) ?? { date, present: 0, marked: 0 });
      const attendance = attendanceFor(dates);
      const upcoming = await tx.classSession.findMany({
        where: { class: classScope, status: "SCHEDULED", endsAt: { gt: now } },
        orderBy: [{ startsAt: "asc" }, { id: "asc" }],
        take: limit,
        select: {
          id: true,
          startsAt: true,
          endsAt: true,
          class: {
            select: {
              name: true,
              room: true,
              teacher: { select: { user: { select: { fullName: true } } } },
            },
          },
        },
      });
      const enrollment =
        user.role === "TEACHER"
          ? await tx.enrollmentPeriod.findMany({
              where: {
                enrollment: { class: classScope },
                OR: [
                  { startedAt: { lte: now, gte: new Date(+now - 14 * day) } },
                  { endedAt: { lte: now, gte: new Date(+now - 14 * day) } },
                ],
              },
              // Activity uses period timestamps rather than the original enrollment date.
              orderBy: [{ startedAt: "desc" }, { id: "desc" }],
              take: limit,
              select: {
                id: true,
                startedAt: true,
                enrollment: {
                  select: {
                    student: { select: { fullName: true } },
                    class: { select: { name: true } },
                  },
                },
              },
            })
          : [];
      const marks =
        user.role === "TEACHER"
          ? await tx.$queryRaw<{ id: string; className: string; at: Date }[]>`
      SELECT s.id, c.name AS "className", max(a."markedAt") AS at
      FROM "Attendance" a JOIN "ClassSession" s ON s.id=a."sessionId"
      JOIN "Class" c ON c.id=s."classId"
      JOIN "Enrollment" e ON e.id=a."enrollmentId" AND e."classId"=c.id
      WHERE c."archivedAt" IS NULL ${teacherFilter}
        AND a."markedAt" >= (${new Date(+now - 14 * day).toISOString()}::timestamptz AT TIME ZONE 'UTC') AND a."markedAt" <= (${now.toISOString()}::timestamptz AT TIME ZONE 'UTC')
      GROUP BY s.id,c.name ORDER BY at DESC,s.id LIMIT ${limit}
    `
          : [];
      const systemActivity =
        user.role === "ADMIN"
          ? await tx.systemActivity.findMany({
              where: {
                entityType: {
                  notIn: [
                    "EnrollmentPeriod",
                    "InvoiceItem",
                    "InvoiceSessionSnapshot",
                  ],
                },
                occurredAt: { gte: new Date(+now - 14 * day), lte: now },
              },
              orderBy: [{ occurredAt: "desc" }, { id: "desc" }],
              take: limit,
              select: {
                id: true,
                kind: true,
                action: true,
                entityType: true,
                entityName: true,
                relatedName: true,
                actorName: true,
                occurredAt: true,
              },
            })
          : [];
      const activity = [
        ...systemActivity.map((entry) => ({
          id: `system-${entry.id}`,
          kind:
            entry.kind === "STUDENT_CREATED"
              ? ("STUDENT_CREATED" as const)
              : ("SYSTEM" as const),
          action: entry.action,
          entityType: entry.entityType,
          at: entry.occurredAt,
          studentName: entry.entityName,
          actorName: entry.actorName,
          className: entry.relatedName,
        })),
        ...enrollment.map((e) => ({
          id: `enrollment-${e.id}`,
          kind: "ENROLLED" as const,
          at: e.startedAt,
          studentName: e.enrollment.student.fullName,
          className: e.enrollment.class.name,
        })),
        ...marks.map((m) => ({
          id: `attendance-${m.id}`,
          kind: "ATTENDANCE" as const,
          at: m.at,
          studentName: null,
          className: m.className,
        })),
      ]
        .sort((a, b) => +b.at - +a.at || a.id.localeCompare(b.id))
        .slice(0, limit);
      return {
        students,
        teacherProfile: teacherProfile && {
          fullName: teacherProfile.user.fullName,
          email: teacherProfile.user.email,
          isActive: teacherProfile.user.isActive,
          employeeCode: teacherProfile.employeeCode,
          subject: teacherProfile.subject,
        },
        comparisonAttendance: comparison
          ? attendanceFor(comparison.dates)
          : null,
        classes,
        teachers,
        attendance,
        upcoming,
        activity,
        asOf: now,
      };
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
  );
}
