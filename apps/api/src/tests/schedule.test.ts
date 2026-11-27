import assert from "node:assert/strict";
import { test } from "node:test";
import { once } from "node:events";
import { randomUUID } from "node:crypto";

process.env.AUTH_JWT_SECRET = "isolated-schedule-test-secret-32-bytes-long";
process.env.DATABASE_URL = "postgresql://unused:unused@127.0.0.1:1/unused";

const { app } = await import("../app.js");
const { getPrisma } = await import("../lib/prisma.js");
const { issueAccessToken } = await import("../auth/token.js");

test("Recurring Schedule CRUD and Lifecycle regression", async (t) => {
  const db = getPrisma();
  const teacherA = randomUUID();
  const teacherB = randomUUID();

  type ClassRow = {
    id: string;
    teacherId: string;
    room: string;
    archivedAt: Date | null;
  };

  type ScheduleRow = {
    id: string;
    classId: string;
    dayOfWeek: number;
    startTime: string;
    endTime: string;
    room: string | null;
    isActive: boolean;
  };

  type Where = {
    id?: string;
    classId?: string;
    teacherId?: string;
    dayOfWeek?: number;
    archivedAt?: null;
    isActive?: boolean;
    startTime?: { lt: string };
    endTime?: { gt: string };
    class?: {
      teacherId?: string;
      archivedAt?: null;
    };
  };

  const classes: ClassRow[] = [
    {
      id: randomUUID(),
      teacherId: teacherA,
      room: "B202",
      archivedAt: null,
    },
    {
      id: randomUUID(),
      teacherId: teacherA,
      room: "B203",
      archivedAt: null,
    },
    {
      id: randomUUID(),
      teacherId: teacherB,
      room: "B202",
      archivedAt: null,
    },
    {
      id: randomUUID(),
      teacherId: teacherB,
      room: "B204",
      archivedAt: null,
    },
  ];

  const [classA, classB, classC, classD] = classes;

  const schedules: ScheduleRow[] = [];
  const linked = new Set<string>();
  const restores: (() => void)[] = [];

  function mock(target: object, key: string, fn: unknown) {
    const obj = target as Record<string, unknown>;
    const original = obj[key];

    obj[key] = fn;

    restores.push(() => {
      obj[key] = original;
    });
  }

  function hydrate(row: ScheduleRow) {
    return {
      ...row,
      class: classes.find((c) => c.id === row.classId)!,
    };
  }

  function findSchedules(where: Where) {
    return schedules
      .map(hydrate)
      .filter(
        (s) =>
          (!where.id || s.id === where.id) &&
          (!where.classId || s.classId === where.classId) &&
          (where.isActive === undefined || s.isActive === where.isActive) &&
          (where.dayOfWeek === undefined || s.dayOfWeek === where.dayOfWeek) &&
          (!where.startTime || s.startTime < where.startTime.lt) &&
          (!where.endTime || s.endTime > where.endTime.gt) &&
          (!where.class?.teacherId ||
            s.class.teacherId === where.class.teacherId) &&
          (where.class?.archivedAt !== null || s.class.archivedAt === null),
      );
  }

  // ==========================================================
  // PRISMA MOCKS
  // ==========================================================

  mock(db.user, "findUnique", async ({ where }: { where: { id: string } }) => ({
    id: where.id,
    fullName: "Test User",
    email: "test@example.com",
    isActive: true,
    registrationStatus: "APPROVED",
    role: where.id === "admin" ? "ADMIN" : "TEACHER",
    teacherProfile: where.id === "admin" ? null : { id: teacherA },
  }));

  mock(
    db.class,
    "findFirst",
    async ({ where }: { where: Where }) =>
      classes.find(
        (c) =>
          c.id === where.id &&
          (!where.teacherId || c.teacherId === where.teacherId) &&
          (where.archivedAt !== null || c.archivedAt === null),
      ) ?? null,
  );

  mock(db.schedule, "findMany", async ({ where }: { where: Where }) =>
    findSchedules(where),
  );

  mock(
    db.schedule,
    "findFirst",
    async ({ where }: { where: Where }) => findSchedules(where)[0] ?? null,
  );

  mock(
    db.schedule,
    "findUnique",
    async ({ where }: { where: Where }) => findSchedules(where)[0] ?? null,
  );

  mock(
    db.schedule,
    "findUniqueOrThrow",
    async ({ where }: { where: Where }) => {
      const result = findSchedules(where)[0];

      if (!result) {
        throw Object.assign(new Error("Schedule not found"), { code: "P2025" });
      }

      return result;
    },
  );

  mock(
    db.schedule,
    "create",
    async ({ data }: { data: Omit<ScheduleRow, "id"> }) => {
      const row: ScheduleRow = {
        id: randomUUID(),
        ...data,
        isActive: data.isActive ?? true,
      };

      schedules.push(row);
      return row;
    },
  );

  mock(
    db.schedule,
    "update",
    async ({
      where,
      data,
    }: {
      where: { id: string };
      data: Partial<ScheduleRow>;
    }) => {
      const row = schedules.find((s) => s.id === where.id)!;

      Object.assign(row, data);
      return row;
    },
  );

  mock(db.schedule, "delete", async ({ where }: { where: { id: string } }) => {
    const index = schedules.findIndex((s) => s.id === where.id);

    return schedules.splice(index, 1)[0];
  });

  mock(
    db.classSession,
    "count",
    async ({ where }: { where: { scheduleId: string } }) =>
      linked.has(where.scheduleId) ? 1 : 0,
  );

  mock(db, "$transaction", async (fn: (tx: typeof db) => unknown) => fn(db));

  // ==========================================================
  // HTTP SERVER
  // ==========================================================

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
      token = adminToken,
    ) {
      const response = await fetch(base + path, {
        method,
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });

      const raw = await response.text();

      assert.equal(response.status, expected, `${method} ${path}: ${raw}`);

      return raw ? JSON.parse(raw) : null;
    }

    const path = (id: string) => `/classes/${id}/schedules`;

    const statusPath = (id: string) => `/schedules/${id}/status`;

    const payload = {
      dayOfWeek: 1,
      startTime: "18:00",
      endTime: "19:30",
      room: null,
    };

    let scheduleId = "";
    let otherId = "";
    let replacementId = "";

    // ========================================================
    // M21.2.2 - CRUD REGRESSION
    // ========================================================

    await t.test("Reject invalid weekday and time", async () => {
      await request("POST", path(classA.id), 400, {
        ...payload,
        dayOfWeek: 8,
      });

      await request("POST", path(classA.id), 400, {
        ...payload,
        startTime: "25:00",
      });

      await request("POST", path(classA.id), 400, {
        ...payload,
        endTime: "17:00",
      });
    });

    await t.test("ADMIN creates and reads schedule", async () => {
      const created = await request("POST", path(classA.id), 201, payload);

      scheduleId = created.data.id;

      assert.ok(scheduleId);
      assert.equal(created.data.isActive, true);

      const list = await request("GET", path(classA.id), 200);

      assert.equal(list.data.total, 1);

      const detail = await request("GET", `/schedules/${scheduleId}`, 200);

      assert.equal(detail.data.startTime, "18:00");
      assert.equal(detail.data.isActive, true);
    });

    await t.test("Reject same-class conflict", async () => {
      await request("POST", path(classA.id), 409, payload);
    });

    await t.test("Reject same-teacher conflict", async () => {
      await request("POST", path(classB.id), 409, payload);
    });

    await t.test("Reject same-room conflict", async () => {
      await request("POST", path(classC.id), 409, payload);
    });

    await t.test("Allow independent schedule", async () => {
      const result = await request("POST", path(classD.id), 201, payload);

      otherId = result.data.id;
    });

    await t.test("Allow adjacent time slots", async () => {
      await request("POST", path(classA.id), 201, {
        ...payload,
        startTime: "19:30",
        endTime: "20:30",
      });
    });

    await t.test("TEACHER read authorization", async () => {
      await request("GET", path(classA.id), 200, undefined, teacherToken);

      await request("GET", path(classD.id), 404, undefined, teacherToken);

      await request(
        "GET",
        `/schedules/${otherId}`,
        404,
        undefined,
        teacherToken,
      );
    });

    await t.test("TEACHER cannot modify schedules", async () => {
      await request("POST", path(classA.id), 403, payload, teacherToken);

      await request(
        "PATCH",
        `/schedules/${scheduleId}`,
        403,
        { endTime: "19:00" },
        teacherToken,
      );

      await request(
        "DELETE",
        `/schedules/${scheduleId}`,
        403,
        undefined,
        teacherToken,
      );
    });

    await t.test("ADMIN updates schedule", async () => {
      await request("PATCH", `/schedules/${scheduleId}`, 409, {
        endTime: "19:45",
      });

      const result = await request("PATCH", `/schedules/${scheduleId}`, 200, {
        endTime: "19:15",
      });

      assert.equal(result.data.endTime, "19:15");
    });

    await t.test("Protect linked ClassSessions", async () => {
      linked.add(scheduleId);

      await request("PATCH", `/schedules/${scheduleId}`, 409, {
        endTime: "19:00",
      });

      await request("DELETE", `/schedules/${scheduleId}`, 409);

      assert.ok(schedules.some((s) => s.id === scheduleId));
    });

    // ========================================================
    // M21.3.4 - SCHEDULE LIFECYCLE
    // ========================================================

    await t.test("Reject invalid lifecycle payload", async () => {
      await request("PATCH", statusPath(scheduleId), 400, {
        isActive: "false",
      });

      await request("PATCH", statusPath(scheduleId), 400, {});
    });

    await t.test("TEACHER cannot deactivate schedule", async () => {
      await request(
        "PATCH",
        statusPath(scheduleId),
        403,
        { isActive: false },
        teacherToken,
      );

      assert.equal(schedules.find((s) => s.id === scheduleId)?.isActive, true);
    });

    await t.test("ADMIN deactivates linked schedule", async () => {
      const result = await request("PATCH", statusPath(scheduleId), 200, {
        isActive: false,
      });

      assert.equal(result.data.isActive, false);
      assert.ok(linked.has(scheduleId));
    });

    await t.test("Repeated deactivation is idempotent", async () => {
      const result = await request("PATCH", statusPath(scheduleId), 200, {
        isActive: false,
      });

      assert.equal(result.data.isActive, false);
      assert.ok(linked.has(scheduleId));
    });

    await t.test("Inactive schedule remains readable", async () => {
      const result = await request("GET", `/schedules/${scheduleId}`, 200);

      assert.equal(result.data.isActive, false);
    });

    await t.test("Inactive schedule releases its time slot", async () => {
      const replacement = await request("POST", path(classB.id), 201, payload);

      replacementId = replacement.data.id;

      assert.ok(replacementId);
      assert.equal(replacement.data.isActive, true);
    });

    await t.test("Reject reactivation with conflict", async () => {
      await request("PATCH", statusPath(scheduleId), 409, { isActive: true });

      assert.equal(schedules.find((s) => s.id === scheduleId)?.isActive, false);
    });

    await t.test(
      "Inactive linked schedule still cannot be deleted",
      async () => {
        await request("DELETE", `/schedules/${scheduleId}`, 409);

        assert.ok(linked.has(scheduleId));
      },
    );

    await t.test("Reactivate schedule after resolving conflict", async () => {
      await request("DELETE", `/schedules/${replacementId}`, 204);

      const result = await request("PATCH", statusPath(scheduleId), 200, {
        isActive: true,
      });

      assert.equal(result.data.isActive, true);
      assert.ok(linked.has(scheduleId));
    });

    await t.test("TEACHER cannot reactivate schedule", async () => {
      await request("PATCH", statusPath(scheduleId), 200, { isActive: false });

      await request(
        "PATCH",
        statusPath(scheduleId),
        403,
        { isActive: true },
        teacherToken,
      );

      assert.equal(schedules.find((s) => s.id === scheduleId)?.isActive, false);

      await request("PATCH", statusPath(scheduleId), 200, { isActive: true });
    });

    await t.test("Reactivated schedule blocks conflicts again", async () => {
      await request("POST", path(classB.id), 409, payload);
    });

    await t.test("Reject lifecycle update for missing schedule", async () => {
      await request("PATCH", statusPath(randomUUID()), 404, {
        isActive: false,
      });
    });

    await t.test("ADMIN deletes unused schedule", async () => {
      await request("DELETE", `/schedules/${otherId}`, 204);

      await request("GET", `/schedules/${otherId}`, 404);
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
