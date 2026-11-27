import assert from "node:assert/strict";
import { test } from "node:test";
import { once } from "node:events";
import { randomUUID } from "node:crypto";

process.env.AUTH_JWT_SECRET = "isolated-schedule-integration-secret-32-bytes";
process.env.DATABASE_URL = "postgresql://unused:unused@127.0.0.1:1/unused";

const { app } = await import("../app.js");
const { getPrisma } = await import("../lib/prisma.js");
const { issueAccessToken } = await import("../auth/token.js");

test("M21.4.1 - Schedule API Integration", async (t) => {
  const db = getPrisma();
  const restores: Array<() => void> = [];

  type Status = "SCHEDULED" | "COMPLETED" | "CANCELLED";

  type SessionRow = {
    id: string;
    classId: string;
    scheduleId: string | null;
    startsAt: Date;
    endsAt: Date;
    status: Status;
    attendanceCount: number;
  };

  const classId = randomUUID();
  const otherClassId = randomUUID();
  const teacherId = randomUUID();

  const activeSchedule = {
    id: randomUUID(),
    classId,
    dayOfWeek: 1,
    startTime: "18:00",
    endTime: "19:30",
    room: "B202",
    isActive: true,
  };

  const inactiveSchedule = {
    id: randomUUID(),
    classId,
    dayOfWeek: 2,
    startTime: "18:00",
    endTime: "19:30",
    room: "B202",
    isActive: false,
  };

  const schedules = [activeSchedule, inactiveSchedule];
  const sessions: SessionRow[] = [];

  let createCalls = 0;
  let deleteCalls = 0;
  let simulateDeleteConflict = false;

  function mock(target: object, key: string, fn: unknown) {
    const obj = target as Record<string, unknown>;
    const original = obj[key];

    obj[key] = fn;

    restores.push(() => {
      obj[key] = original;
    });
  }

  function addSession(
    status: Status,
    attendanceCount = 0,
    overrides: Partial<SessionRow> = {},
  ) {
    const row: SessionRow = {
      id: randomUUID(),
      classId,
      scheduleId: null,
      startsAt: new Date("2026-12-28T11:00:00Z"),
      endsAt: new Date("2026-12-28T12:30:00Z"),
      status,
      attendanceCount,
      ...overrides,
    };

    sessions.push(row);
    return row;
  }

  function hydrate(row: SessionRow) {
    return {
      ...row,
      class: {
        teacherId,
        room: "B202",
        archivedAt: null,
      },
      schedule: schedules.find((s) => s.id === row.scheduleId) ?? null,
      _count: {
        attendance: row.attendanceCount,
      },
    };
  }

  // ======================================================
  // AUTHENTICATION MOCK
  // ======================================================

  mock(db.user, "findUnique", async ({ where }: { where: { id: string } }) => ({
    id: where.id,
    fullName: "Integration Test User",
    email: "integration@test.local",
    isActive: true,
    registrationStatus: "APPROVED",
    role: where.id === "admin" ? "ADMIN" : "TEACHER",
    teacherProfile: where.id === "admin" ? null : { id: teacherId },
  }));

  // ======================================================
  // CLASS AND SCHEDULE MOCK
  // ======================================================

  mock(
    db.class,
    "findFirst",
    async ({
      where,
      select,
    }: {
      where: { id: string; archivedAt?: null };
      select: {
        schedules?:
          | boolean
          | {
              where?: { isActive?: boolean };
            };
      };
    }) => {
      if (where.id !== classId) return null;

      const activeFilter =
        typeof select.schedules === "object"
          ? select.schedules.where?.isActive
          : undefined;

      return {
        id: classId,
        teacherId,
        room: "B202",
        schedules: schedules.filter(
          (s) => activeFilter === undefined || s.isActive === activeFilter,
        ),
      };
    },
  );

  // ======================================================
  // SESSION MOCKS
  // ======================================================

  mock(
    db.classSession,
    "findMany",
    async ({
      where,
    }: {
      where: {
        startsAt: { lt: Date };
        endsAt: { gt: Date };
      };
    }) =>
      sessions
        .filter(
          (s) => s.startsAt < where.startsAt.lt && s.endsAt > where.endsAt.gt,
        )
        .map(hydrate),
  );

  mock(
    db.classSession,
    "findUnique",
    async ({ where }: { where: { id: string } }) => {
      const row = sessions.find((s) => s.id === where.id);

      return row ? hydrate(row) : null;
    },
  );

  mock(
    db.classSession,
    "createMany",
    async ({
      data,
    }: {
      data: Array<{
        classId: string;
        scheduleId: string | null;
        startsAt: Date;
        endsAt: Date;
        status: Status;
      }>;
    }) => {
      createCalls++;

      for (const item of data) {
        sessions.push({
          id: randomUUID(),
          attendanceCount: 0,
          ...item,
        });
      }

      return { count: data.length };
    },
  );

  mock(
    db.classSession,
    "deleteMany",
    async ({
      where,
    }: {
      where: {
        id: string;
        class: { archivedAt: null };
        status: { in: Status[] };
        attendance: { none: object };
      };
    }) => {
      deleteCalls++;

      // Verify the safeguards remain in the write query.
      assert.equal(where.class.archivedAt, null);

      assert.deepEqual([...where.status.in].sort(), ["CANCELLED", "SCHEDULED"]);

      assert.deepEqual(where.attendance.none, {});

      if (simulateDeleteConflict) {
        return { count: 0 };
      }

      const index = sessions.findIndex(
        (s) =>
          s.id === where.id &&
          where.status.in.includes(s.status) &&
          s.attendanceCount === 0,
      );

      if (index === -1) return { count: 0 };

      sessions.splice(index, 1);

      return { count: 1 };
    },
  );

  mock(
    db,
    "$transaction",
    async (
      fn: (tx: typeof db) => unknown,
      options: { isolationLevel: string },
    ) => {
      assert.equal(options.isolationLevel, "Serializable");

      return fn(db);
    },
  );

  // ======================================================
  // HTTP SERVER
  // ======================================================

  const server = app.listen(0, "127.0.0.1");

  try {
    await once(server, "listening");

    const address = server.address();

    assert.ok(address && typeof address !== "string");

    const base = `http://127.0.0.1:${address.port}/api`;

    const adminToken = await issueAccessToken("admin", "ADMIN");

    const teacherToken = await issueAccessToken("teacher", "TEACHER");

    async function request(
      method: string,
      path: string,
      expected: number,
      body?: unknown,
      token: string | null = adminToken,
    ) {
      const headers: Record<string, string> = {
        "Content-Type": "application/json",
      };

      if (token) {
        headers.Authorization = `Bearer ${token}`;
      }

      const response = await fetch(base + path, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
      });

      const raw = await response.text();

      assert.equal(response.status, expected, `${method} ${path}: ${raw}`);

      return raw ? JSON.parse(raw) : null;
    }

    const generatePath = `/classes/${classId}/sessions/generate`;

    const sessionPath = (id: string) => `/sessions/${id}`;

    // Monday and Tuesday.
    const range = {
      from: "2026-12-07",
      to: "2026-12-08",
    };

    // ====================================================
    // GENERATION INTEGRATION
    // ====================================================

    await t.test("TC01 - Require authentication", async () => {
      await request(
        "POST",
        generatePath,
        401,
        { ...range, dryRun: false },
        null,
      );

      assert.equal(createCalls, 0);
    });

    await t.test("TC02 - TEACHER cannot generate", async () => {
      await request(
        "POST",
        generatePath,
        403,
        { ...range, dryRun: false },
        teacherToken,
      );

      assert.equal(createCalls, 0);
    });

    await t.test("TC03 - Preview excludes inactive schedules", async () => {
      const result = await request("POST", generatePath, 200, {
        ...range,
        dryRun: true,
      });

      assert.equal(result.data.items.length, 1);
      assert.equal(result.data.summary.toCreate, 1);

      assert.equal(result.data.items[0].scheduleId, activeSchedule.id);

      assert.equal(result.data.items[0].date, "2026-12-07");
    });

    await t.test("TC04 - Preview does not write sessions", async () => {
      const result = await request("POST", generatePath, 200, {
        ...range,
        dryRun: true,
      });

      assert.equal(result.data.created, 0);
      assert.equal(createCalls, 0);
      assert.equal(sessions.length, 0);
    });

    await t.test("TC05 - Generate active schedules only", async () => {
      const result = await request("POST", generatePath, 201, {
        ...range,
        dryRun: false,
      });

      assert.equal(result.data.created, 1);
      assert.equal(sessions.length, 1);
      assert.equal(createCalls, 1);

      assert.equal(sessions[0].scheduleId, activeSchedule.id);

      assert.equal(
        sessions[0].startsAt.toISOString(),
        "2026-12-07T11:00:00.000Z",
      );
    });

    await t.test("TC06 - Repeated generation is idempotent", async () => {
      const result = await request("POST", generatePath, 200, {
        ...range,
        dryRun: false,
      });

      assert.equal(result.data.created, 0);
      assert.equal(result.data.summary.skipped, 1);
      assert.equal(sessions.length, 1);
      assert.equal(createCalls, 1);
    });

    await t.test(
      "TC07 - Reject generation with no active schedules",
      async () => {
        activeSchedule.isActive = false;

        try {
          await request("POST", generatePath, 409, { ...range, dryRun: false });

          assert.equal(sessions.length, 1);
          assert.equal(createCalls, 1);
        } finally {
          activeSchedule.isActive = true;
        }
      },
    );

    await t.test("TC08 - Conflict prevents all generation writes", async () => {
      addSession("SCHEDULED", 0, {
        classId: otherClassId,
        startsAt: new Date("2026-12-14T11:00:00Z"),
        endsAt: new Date("2026-12-14T12:30:00Z"),
      });

      const previousCount = sessions.length;
      const previousCalls = createCalls;

      const result = await request("POST", generatePath, 409, {
        from: "2026-12-14",
        to: "2026-12-21",
        dryRun: false,
      });

      assert.equal(result.error.code, "SESSION_CONFLICT");

      assert.equal(result.error.details.summary.conflicts, 1);

      assert.equal(result.error.details.summary.toCreate, 1);

      assert.equal(sessions.length, previousCount);
      assert.equal(createCalls, previousCalls);
    });

    // ====================================================
    // PERMANENT DELETE INTEGRATION
    // ====================================================

    await t.test("TC09 - TEACHER cannot delete sessions", async () => {
      const row = addSession("SCHEDULED");
      const previousCalls = deleteCalls;

      await request(
        "DELETE",
        sessionPath(row.id),
        403,
        undefined,
        teacherToken,
      );

      assert.ok(sessions.some((s) => s.id === row.id));
      assert.equal(deleteCalls, previousCalls);
    });

    await t.test("TC10 - Reject missing session", async () => {
      await request("DELETE", sessionPath(randomUUID()), 404);
    });

    await t.test("TC11 - Protect completed session", async () => {
      const row = addSession("COMPLETED");
      const previousCalls = deleteCalls;

      const result = await request("DELETE", sessionPath(row.id), 409);

      assert.equal(result.error.code, "INVALID_SESSION_STATUS");

      assert.ok(sessions.some((s) => s.id === row.id));
      assert.equal(deleteCalls, previousCalls);
    });

    await t.test("TC12 - Protect session with attendance", async () => {
      const row = addSession("SCHEDULED", 3);
      const previousCalls = deleteCalls;

      const result = await request("DELETE", sessionPath(row.id), 409);

      assert.equal(result.error.code, "SESSION_HAS_ATTENDANCE");

      assert.equal(row.attendanceCount, 3);
      assert.ok(sessions.some((s) => s.id === row.id));
      assert.equal(deleteCalls, previousCalls);
    });

    await t.test("TC13 - ADMIN deletes scheduled session", async () => {
      const row = addSession("SCHEDULED");

      const result = await request("DELETE", sessionPath(row.id), 204);

      assert.equal(result, null);

      assert.ok(!sessions.some((s) => s.id === row.id));

      await request("DELETE", sessionPath(row.id), 404);
    });

    await t.test("TC14 - ADMIN deletes cancelled session", async () => {
      const row = addSession("CANCELLED");

      await request("DELETE", sessionPath(row.id), 204);

      assert.ok(!sessions.some((s) => s.id === row.id));
    });

    await t.test("TC15 - Reject concurrent session change", async () => {
      const row = addSession("SCHEDULED");

      simulateDeleteConflict = true;

      try {
        const result = await request("DELETE", sessionPath(row.id), 409);

        assert.equal(result.error.code, "SESSION_STATE_CONFLICT");

        assert.ok(sessions.some((s) => s.id === row.id));
      } finally {
        simulateDeleteConflict = false;
      }
    });
  } finally {
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
    });

    for (const restore of restores.reverse()) {
      restore();
    }
  }
});
