import assert from "node:assert/strict";
import { test } from "node:test";
import { once } from "node:events";
import { randomUUID } from "node:crypto";

process.env.AUTH_JWT_SECRET = "isolated-schedule-test-secret-32-bytes-long";
process.env.DATABASE_URL = "postgresql://unused:unused@127.0.0.1:1/unused";

const { app } = await import("../app.js");
const { getPrisma } = await import("../lib/prisma.js");
const { issueAccessToken } = await import("../auth/token.js");

test("M21.2.2 - Recurring Schedule CRUD regression", async (t) => {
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
  };

  type Where = {
    id?: string;
    classId?: string;
    teacherId?: string;
    dayOfWeek?: number;
    archivedAt?: null;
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
          (where.dayOfWeek === undefined || s.dayOfWeek === where.dayOfWeek) &&
          (!where.startTime || s.startTime < where.startTime.lt) &&
          (!where.endTime || s.endTime > where.endTime.gt) &&
          (!where.class?.teacherId ||
            s.class.teacherId === where.class.teacherId) &&
          (where.class?.archivedAt !== null || s.class.archivedAt === null),
      );
  }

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
    "create",
    async ({ data }: { data: Omit<ScheduleRow, "id"> }) => {
      const row = { id: randomUUID(), ...data };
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

    const payload = {
      dayOfWeek: 1,
      startTime: "18:00",
      endTime: "19:30",
      room: null,
    };

    let scheduleId = "";
    let otherId = "";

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

      const list = await request("GET", path(classA.id), 200);

      assert.equal(list.data.total, 1);

      const detail = await request("GET", `/schedules/${scheduleId}`, 200);

      assert.equal(detail.data.startTime, "18:00");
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
