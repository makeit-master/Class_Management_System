import assert from "node:assert/strict";
import { once } from "node:events";
import { test } from "node:test";

process.env.AUTH_JWT_SECRET = "isolated-calendar-test-secret-32-bytes-long";
process.env.DATABASE_URL = "postgresql://unused:unused@127.0.0.1:1/unused";

const { app } = await import("../app.js");
const { getPrisma } = await import("../lib/prisma.js");
const { issueAccessToken } = await import("../auth/token.js");

test("TEACHER cannot read another teacher's calendar", async () => {
  const db = getPrisma();
  const restores: Array<() => void> = [];

  function mock(target: object, key: string, fn: unknown) {
    const obj = target as Record<string, unknown>;
    const original = obj[key];

    obj[key] = fn;
    restores.push(() => {
      obj[key] = original;
    });
  }

  const myTeacherId = "00000000-0000-4000-8000-000000000001";
  const otherTeacherId = "00000000-0000-4000-8000-000000000002";
  const otherClassId = "00000000-0000-4000-8000-000000000003";

  mock(db.user, "findUnique", async () => ({
    id: "teacher-user",
    fullName: "Test Teacher",
    email: "teacher@test.local",
    role: "TEACHER",
    isActive: true,
    registrationStatus: "APPROVED",
    teacherProfile: { id: myTeacherId },
  }));

  // Simulate a session belonging to another teacher.
  // The stub returns it only when the authorization
  // filter does not exclude that teacher.
  const foreignSession = {
    id: "00000000-0000-4000-8000-000000000004",
    classId: otherClassId,
    scheduleId: null,
    startsAt: new Date("2026-11-10T11:00:00Z"),
    endsAt: new Date("2026-11-10T12:30:00Z"),
    status: "SCHEDULED",
    class: {
      id: otherClassId,
      name: "Other Teacher Class",
      subject: "Mathematics",
      room: "B202",
    },
  };

  type CalendarWhere = {
    classId?: string;
    class?: {
      teacherId?: string;
      archivedAt?: null;
    };
  };

  function visibleSessions(where: CalendarWhere) {
    const matchesClass = !where.classId || where.classId === otherClassId;

    const matchesTeacher =
      !where.class?.teacherId || where.class.teacherId === otherTeacherId;

    return matchesClass && matchesTeacher ? [foreignSession] : [];
  }

  mock(
    db.classSession,
    "findMany",
    async ({ where }: { where: CalendarWhere }) => visibleSessions(where),
  );

  mock(
    db.classSession,
    "count",
    async ({ where }: { where: CalendarWhere }) =>
      visibleSessions(where).length,
  );

  const server = app.listen(0, "127.0.0.1");

  try {
    await once(server, "listening");

    const address = server.address();
    assert.ok(address && typeof address !== "string");

    const token = await issueAccessToken("teacher-user", "TEACHER");

    const from = encodeURIComponent("2026-11-01T00:00:00+07:00");
    const to = encodeURIComponent("2026-12-01T00:00:00+07:00");

    const url =
      `http://127.0.0.1:${address.port}` +
      `/api/calendar/sessions?from=${from}&to=${to}` +
      `&classId=${otherClassId}`;

    const response = await fetch(url, {
      headers: {
        Authorization: `Bearer ${token}`,
      },
    });

    assert.equal(response.status, 200);

    const body = (await response.json()) as {
      success: boolean;
      data: {
        items: Array<{ id: string }>;
        pagination: { total: number };
      };
    };

    assert.equal(body.success, true);
    assert.equal(body.data.items.length, 0);
    assert.equal(body.data.pagination.total, 0);
  } finally {
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
    });

    for (const restore of restores.reverse()) {
      restore();
    }
  }
});
