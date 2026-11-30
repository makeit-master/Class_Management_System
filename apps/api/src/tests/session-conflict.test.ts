import assert from "node:assert/strict";
import { test } from "node:test";
import { once } from "node:events";
import { randomUUID } from "node:crypto";

process.env.AUTH_JWT_SECRET = "isolated-session-conflict-secret-32-bytes";
process.env.DATABASE_URL = "postgresql://unused:unused@127.0.0.1:1/unused";

const { app } = await import("../app.js");
const { getPrisma } = await import("../lib/prisma.js");
const { issueAccessToken } = await import("../auth/token.js");

test("M21.4.3 - Session Conflict and Data Integrity", async (t) => {
  const db = getPrisma();
  const restores: (() => void)[] = [];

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

  const teacherA = randomUUID();
  const teacherB = randomUUID();

  const classA = {
    id: randomUUID(),
    teacherId: teacherA,
    room: "B202",
    archivedAt: null,
  };

  const classB = {
    id: randomUUID(),
    teacherId: teacherA,
    room: "B203",
    archivedAt: null,
  };

  const classC = {
    id: randomUUID(),
    teacherId: teacherB,
    room: " b202 ",
    archivedAt: null,
  };

  const classD = {
    id: randomUUID(),
    teacherId: teacherB,
    room: "B204",
    archivedAt: null,
  };

  const classes = [classA, classB, classC, classD];

  const inactiveSchedule = {
    id: randomUUID(),
    classId: classD.id,
    room: null,
    isActive: false,
  };

  const roomOverrideSchedule = {
    id: randomUUID(),
    classId: classD.id,
    room: "B202",
    isActive: true,
  };

  const schedules = [inactiveSchedule, roomOverrideSchedule];

  const sessions: SessionRow[] = [];

  let simulateTransactionConflict = false;
  let simulateCommitConflict = false;

  class DriverAdapterError extends Error {
    constructor() {
      super("TransactionWriteConflict", {
        cause: { kind: "TransactionWriteConflict", originalCode: "40001" },
      });
    }
  }

  function mock(target: object, key: string, fn: unknown) {
    const obj = target as Record<string, unknown>;
    const original = obj[key];

    obj[key] = fn;

    restores.push(() => {
      obj[key] = original;
    });
  }

  function date(time: string) {
    return new Date(`2026-12-07T${time}:00+07:00`);
  }

  function payload(start: string, end: string) {
    return {
      startsAt: date(start).toISOString(),
      endsAt: date(end).toISOString(),
    };
  }

  function addSession(
    classId: string,
    start: string,
    end: string,
    status: Status = "SCHEDULED",
    attendanceCount = 0,
  ) {
    const item: SessionRow = {
      id: randomUUID(),
      classId,
      scheduleId: null,
      startsAt: date(start),
      endsAt: date(end),
      status,
      attendanceCount,
    };

    sessions.push(item);

    return item;
  }

  function hydrate(row: SessionRow) {
    return {
      ...row,

      class: classes.find((item) => item.id === row.classId)!,

      schedule: schedules.find((item) => item.id === row.scheduleId) ?? null,

      _count: {
        attendance: row.attendanceCount,
      },
    };
  }

  // ======================================================
  // AUTHENTICATION MOCK
  // ======================================================

  mock(db.user, "findUnique", async () => ({
    id: "admin",
    fullName: "Test Admin",
    email: "admin@test.local",
    role: "ADMIN",
    isActive: true,
    registrationStatus: "APPROVED",
    teacherProfile: null,
  }));

  // ======================================================
  // CLASS & SCHEDULE MOCKS
  // ======================================================

  mock(
    db.class,
    "findUnique",
    async ({ where }: { where: { id: string } }) =>
      classes.find((item) => item.id === where.id) ?? null,
  );

  mock(
    db.schedule,
    "findUnique",
    async ({ where }: { where: { id: string } }) =>
      schedules.find((item) => item.id === where.id) ?? null,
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
        id?: { not: string };
        status: { not: Status };
        startsAt: { lt: Date };
        endsAt: { gt: Date };
        class: { archivedAt: null };
      };
    }) => {
      assert.equal(where.status.not, "CANCELLED");
      assert.equal(where.class.archivedAt, null);

      return sessions
        .filter(
          (item) =>
            item.id !== where.id?.not &&
            item.status !== where.status.not &&
            item.startsAt < where.startsAt.lt &&
            item.endsAt > where.endsAt.gt,
        )
        .map(hydrate);
    },
  );

  mock(
    db.classSession,
    "findUnique",
    async ({ where }: { where: { id: string } }) => {
      const item = sessions.find((item) => item.id === where.id);

      return item ? hydrate(item) : null;
    },
  );

  mock(
    db.classSession,
    "findUniqueOrThrow",
    async ({ where }: { where: { id: string } }) => {
      const item = sessions.find((item) => item.id === where.id);

      if (!item) throw new Error("Session not found");

      return hydrate(item);
    },
  );

  mock(
    db.classSession,
    "create",
    async ({ data }: { data: Omit<SessionRow, "id" | "attendanceCount"> }) => {
      const item: SessionRow = {
        id: randomUUID(),
        attendanceCount: 0,
        ...data,
      };

      sessions.push(item);

      return item;
    },
  );

  mock(
    db.classSession,
    "updateMany",
    async ({
      where,
      data,
    }: {
      where: {
        id: string;
        status: Status;
        class: { archivedAt: null };
        attendance: { none: object };
      };

      data: Partial<SessionRow>;
    }) => {
      assert.equal(where.status, "SCHEDULED");
      assert.equal(where.class.archivedAt, null);
      assert.deepEqual(where.attendance.none, {});

      const item = sessions.find(
        (item) =>
          item.id === where.id &&
          item.status === where.status &&
          item.attendanceCount === 0,
      );

      if (!item) return { count: 0 };

      Object.assign(item, data);

      return { count: 1 };
    },
  );

  // ======================================================
  // TRANSACTION MOCK
  // ======================================================

  mock(
    db,
    "$transaction",
    async (
      fn: (tx: typeof db) => unknown,
      options: { isolationLevel: string },
    ) => {
      assert.equal(options.isolationLevel, "Serializable");

      if (simulateCommitConflict) throw new DriverAdapterError();
      if (simulateTransactionConflict) {
        throw Object.assign(new Error("Concurrent transaction conflict"), {
          code: "P2034",
        });
      }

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

    const token = await issueAccessToken("admin", "ADMIN");

    async function request(
      method: string,
      path: string,
      expected: number,
      body: unknown,
    ) {
      const before = structuredClone(sessions);

      const response = await fetch(base + path, {
        method,

        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },

        body: JSON.stringify(body),
      });

      const raw = await response.text();

      assert.equal(response.status, expected, `${method} ${path}: ${raw}`);

      // Failed operations must not change stored sessions.
      if (expected >= 400) {
        assert.deepEqual(sessions, before);
      }

      return raw ? JSON.parse(raw) : null;
    }

    const createPath = (id: string) => `/classes/${id}/sessions`;

    const updatePath = (id: string) => `/sessions/${id}`;

    // Every subtest receives independent session data.

    async function check(name: string, action: () => Promise<void>) {
      await t.test(name, async () => {
        sessions.length = 0;
        simulateTransactionConflict = false;

        addSession(classA.id, "18:00", "19:30");

        await action();
      });
    }

    // ====================================================
    // CREATE SESSION TESTS
    // ====================================================

    await check("TC01 - Reject same-class conflict", async () => {
      const result = await request(
        "POST",
        createPath(classA.id),
        409,
        payload("18:30", "20:00"),
      );

      assert.equal(result.error.code, "SESSION_CONFLICT");
    });

    await check("TC02 - Reject same-teacher conflict", async () => {
      const result = await request(
        "POST",
        createPath(classB.id),
        409,
        payload("18:30", "20:00"),
      );

      assert.equal(result.error.code, "SESSION_CONFLICT");
    });

    await check("TC03 - Reject same-room conflict", async () => {
      const result = await request(
        "POST",
        createPath(classC.id),
        409,
        payload("18:30", "20:00"),
      );

      assert.equal(result.error.code, "SESSION_CONFLICT");
    });

    await check("TC04 - Allow adjacent sessions", async () => {
      await request(
        "POST",
        createPath(classB.id),
        201,
        payload("19:30", "21:00"),
      );

      assert.equal(sessions.length, 2);
    });

    await check("TC05 - Allow independent classes", async () => {
      await request(
        "POST",
        createPath(classD.id),
        201,
        payload("18:30", "20:00"),
      );

      assert.equal(sessions.length, 2);
    });

    await check("TC06 - Ignore cancelled sessions", async () => {
      sessions[0].status = "CANCELLED";

      await request(
        "POST",
        createPath(classB.id),
        201,
        payload("18:30", "20:00"),
      );

      assert.equal(sessions.length, 2);
      assert.equal(sessions[0].status, "CANCELLED");
    });

    await check("TC07 - Reject inactive schedule", async () => {
      const result = await request("POST", createPath(classD.id), 409, {
        ...payload("18:30", "20:00"),
        scheduleId: inactiveSchedule.id,
      });

      assert.equal(result.error.code, "INACTIVE_SCHEDULE");
    });

    await check("TC08 - Detect effective room conflict", async () => {
      const result = await request("POST", createPath(classD.id), 409, {
        ...payload("18:30", "20:00"),
        scheduleId: roomOverrideSchedule.id,
      });

      assert.equal(result.error.code, "SESSION_CONFLICT");
    });

    await check("TC09 - Reject foreign schedule", async () => {
      const result = await request("POST", createPath(classB.id), 400, {
        ...payload("20:00", "21:00"),
        scheduleId: roomOverrideSchedule.id,
      });

      assert.equal(result.error.code, "INVALID_SCHEDULE");
    });

    // ====================================================
    // UPDATE SESSION TESTS
    // ====================================================

    await check("TC10 - Reject update causing conflict", async () => {
      const item = addSession(classB.id, "20:00", "21:00");

      const result = await request(
        "PATCH",
        updatePath(item.id),
        409,
        payload("18:30", "20:00"),
      );

      assert.equal(result.error.code, "SESSION_CONFLICT");
    });

    await check("TC11 - Allow valid update excluding itself", async () => {
      const item = addSession(classB.id, "20:00", "21:00");

      const result = await request(
        "PATCH",
        updatePath(item.id),
        200,
        payload("20:30", "21:30"),
      );

      assert.equal(result.data.startsAt, date("20:30").toISOString());

      assert.equal(item.endsAt.toISOString(), date("21:30").toISOString());
    });

    await check("TC12 - Protect session with attendance", async () => {
      const item = addSession(classB.id, "20:00", "21:00", "SCHEDULED", 3);

      const result = await request(
        "PATCH",
        updatePath(item.id),
        409,
        payload("21:00", "22:00"),
      );

      assert.equal(result.error.code, "SESSION_HAS_ATTENDANCE");

      assert.equal(item.attendanceCount, 3);
    });

    await check("TC13 - Protect completed session", async () => {
      const item = addSession(classB.id, "20:00", "21:00", "COMPLETED");

      const result = await request(
        "PATCH",
        updatePath(item.id),
        409,
        payload("21:00", "22:00"),
      );

      assert.equal(result.error.code, "INVALID_SESSION_STATUS");
    });

    await check("TC14 - Handle concurrent transaction conflict", async () => {
      simulateTransactionConflict = true;

      const result = await request(
        "POST",
        createPath(classD.id),
        409,
        payload("20:00", "21:00"),
      );

      assert.equal(result.error.code, "SESSION_CONFLICT");

      assert.equal(sessions.length, 1);
    });

    await check("A serialization failure during commit returns HTTP 409", async () => {
      simulateCommitConflict = true;
      const result = await request(
        "PATCH",
        updatePath(sessions[0].id),
        409,
        payload("21:00", "22:00"),
      );
      assert.equal(result.error.code, "TRANSACTION_CONFLICT");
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
