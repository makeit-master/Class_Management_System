import assert from "node:assert/strict";
import { test } from "node:test";
import { once } from "node:events";
import { randomUUID } from "node:crypto";

process.env.AUTH_JWT_SECRET = "isolated-class-integrity-test-secret";
process.env.DATABASE_URL = "postgresql://unused:unused@127.0.0.1:1/unused";

const { app } = await import("../app.js");
const { getPrisma } = await import("../lib/prisma.js");
const { issueAccessToken } = await import("../auth/token.js");

type ClassRow = {
  id: string;
  teacherId: string;
  room: string | null;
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
type SessionRow = {
  id: string;
  classId: string;
  startsAt: Date;
  endsAt: Date;
  status: string;
  schedule: { room: string | null } | null;
};
type RowFilter<T> = {
  classId: string | { not: string };
  class?: { archivedAt: null };
} & T;

test("M21.5 HTTP class schedule integrity", async (t) => {
  const db = getPrisma();
  const classId = randomUUID();
  const otherId = randomUUID();
  const oldTeacher = randomUUID();
  const newTeacher = randomUUID();
  const differentTeacher = randomUUID();
  const archivedAt = new Date();
  const future = new Date(Date.now() + 7 * 86400_000);
  const end = new Date(future.getTime() + 3600_000);
  let target: ClassRow;
  let other: ClassRow;
  let schedules: ScheduleRow[];
  let sessions: SessionRow[];
  let teacherActive: boolean;
  let serializationFailure: boolean;
  let teacherLockFailure: boolean;
  let inTransaction = false;
  let writes: number;
  let reads: number;

  function classFor(id: string) {
    assert.ok(id === classId || id === otherId);
    return id === classId ? target : other;
  }

  function matchesClass(id: string, filter: RowFilter<object>) {
    if (typeof filter.classId === "string") return id === filter.classId;
    return (
      id !== filter.classId.not &&
      classFor(id).archivedAt === filter.class?.archivedAt
    );
  }

  function mock(target: object, key: string, implementation: unknown) {
    const object = target as Record<string, unknown>;
    const original = object[key];
    object[key] = implementation;
    t.after(() => {
      object[key] = original;
    });
  }

  mock(db.user, "findUnique", async ({ where }: { where: { id: string } }) => ({
    id: where.id,
    isActive: true,
    registrationStatus: "APPROVED",
    role: where.id === "admin" ? "ADMIN" : "TEACHER",
    teacherProfile: where.id === "admin" ? null : { id: oldTeacher },
  }));
  const tx = {
    class: {
      findUnique: async () => target,
      findUniqueOrThrow: async () => target,
      updateMany: async ({ data }: { data: Partial<ClassRow> }) => {
        writes++;
        target = { ...target, ...data };
        return { count: 1 };
      },
    },
    $queryRaw: async (sql: TemplateStringsArray, teacherId: string) => {
      assert.ok(inTransaction);
      assert.match(sql.join("?"), /FOR SHARE/);
      assert.ok(teacherId === oldTeacher || teacherId === newTeacher);
      if (teacherLockFailure) {
        throw Object.assign(new Error(), {
          code: "P2010",
          meta: { code: "40001" },
        });
      }
      return [{ isActive: teacherActive }];
    },
    schedule: {
      findMany: async ({
        where,
      }: {
        where: RowFilter<{
          isActive: boolean;
          dayOfWeek?: number;
          startTime?: { lt: string };
          endTime?: { gt: string };
        }>;
      }) => {
        assert.ok(inTransaction);
        reads++;
        return schedules
          .filter(
            (row) =>
              matchesClass(row.classId, where) &&
              row.isActive === where.isActive &&
              (where.dayOfWeek === undefined ||
                (row.dayOfWeek === where.dayOfWeek &&
                  row.startTime < where.startTime!.lt &&
                  row.endTime > where.endTime!.gt)),
          )
          .map((row) => ({ ...row, class: classFor(row.classId) }));
      },
    },
    classSession: {
      findMany: async ({
        where,
      }: {
        where: RowFilter<{
          status: { not: string };
          startsAt?: { lt: Date };
          endsAt: { gt: Date };
        }>;
      }) => {
        assert.ok(inTransaction);
        reads++;
        return sessions
          .filter(
            (row) =>
              matchesClass(row.classId, where) &&
              row.status !== where.status.not &&
              row.endsAt > where.endsAt.gt &&
              (!where.startsAt || row.startsAt < where.startsAt.lt),
          )
          .map((row) => ({ ...row, class: classFor(row.classId) }));
      },
    },
  };
  mock(
    db,
    "$transaction",
    async (
      callback: (client: typeof tx) => Promise<unknown>,
      options: { isolationLevel: string },
    ) => {
      assert.equal(options.isolationLevel, "Serializable");
      const before = target;
      inTransaction = true;
      try {
        const result = await callback(tx);
        if (serializationFailure)
          throw Object.assign(new Error(), { code: "P2034" });
        return result;
      } catch (error) {
        target = before;
        throw error;
      } finally {
        inTransaction = false;
      }
    },
  );

  function addSchedule(id: string, fields: Partial<ScheduleRow> = {}) {
    schedules.push({
      id: randomUUID(),
      classId: id,
      dayOfWeek: 1,
      startTime: "10:00",
      endTime: "11:00",
      room: null,
      isActive: true,
      ...fields,
    });
  }

  function addSession(id: string, fields: Partial<SessionRow> = {}) {
    sessions.push({
      id: randomUUID(),
      classId: id,
      startsAt: future,
      endsAt: end,
      status: "SCHEDULED",
      schedule: null,
      ...fields,
    });
  }

  const server = app.listen(0, "127.0.0.1");
  try {
    await once(server, "listening");
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const { port } = address;
    const admin = await issueAccessToken("admin", "ADMIN");
    const teacher = await issueAccessToken("teacher", "TEACHER");
    for (const restoring of [false, true]) {
      function reset() {
        target = {
          id: classId,
          teacherId: restoring ? newTeacher : oldTeacher,
          room: restoring ? "B202" : "A101",
          archivedAt: restoring ? archivedAt : null,
        };
        other = {
          id: otherId,
          teacherId: differentTeacher,
          room: "C303",
          archivedAt: null,
        };
        schedules = [];
        sessions = [];
        teacherActive = true;
        serializationFailure = false;
        teacherLockFailure = false;
        writes = 0;
        reads = 0;
      }

      async function patch(
        status: number,
        token = admin,
        body: object = { teacherId: newTeacher, room: "B202" },
      ) {
        const before = target;
        const response = await fetch(
          `http://127.0.0.1:${port}/api/classes/${classId}${restoring ? "/restore" : ""}`,
          {
            method: "PATCH",
            headers: {
              authorization: `Bearer ${token}`,
              "content-type": "application/json",
            },
            body: JSON.stringify(body),
          },
        );
        const json = await response.json();
        assert.equal(response.status, status, JSON.stringify(json));
        if (status !== 200) {
          assert.equal(json.success, false);
          assert.equal(target, before);
        } else {
          assert.equal(json.success, true);
          assert.equal(json.data.archivedAt, null);
        }
        return json;
      }

      const cases: Array<[string, number, () => void]> = [
        [
          "recurring teacher conflict",
          409,
          () => {
            addSchedule(classId);
            addSchedule(otherId);
            other.teacherId = newTeacher;
          },
        ],
        [
          "recurring normalized room conflict",
          409,
          () => {
            addSchedule(classId);
            addSchedule(otherId, { room: " b202 " });
          },
        ],
        [
          "session teacher conflict",
          409,
          () => {
            addSession(classId);
            addSession(otherId);
            other.teacherId = newTeacher;
          },
        ],
        [
          "ongoing session teacher conflict",
          409,
          () => {
            const ongoing = {
              startsAt: new Date(Date.now() - 3600_000),
              endsAt: new Date(Date.now() + 3600_000),
            };
            addSession(classId, ongoing);
            addSession(otherId, ongoing);
            other.teacherId = newTeacher;
          },
        ],
        [
          "session override room conflict even with an inactive linked template",
          409,
          () => {
            addSchedule(classId, { isActive: false, room: "D404" });
            addSession(classId, { schedule: schedules[0] });
            addSession(otherId, { schedule: { room: " d404 " } });
          },
        ],
        [
          "schedule and session override wins over class room",
          200,
          () => {
            other.room = " b202 ";
            addSchedule(classId, { room: "D404" });
            addSchedule(otherId);
            addSession(classId, { schedule: { room: "D404" } });
            addSession(otherId);
          },
        ],
        [
          "archived external class is ignored",
          200,
          () => {
            other.teacherId = newTeacher;
            other.archivedAt = archivedAt;
            addSchedule(classId);
            addSchedule(otherId);
            addSession(classId);
            addSession(otherId);
          },
        ],
        [
          "inactive schedules, cancelled and past sessions are ignored",
          200,
          () => {
            other.teacherId = newTeacher;
            addSchedule(classId, { isActive: false });
            addSchedule(otherId);
            addSchedule(classId, { dayOfWeek: 2 });
            addSchedule(otherId, { dayOfWeek: 2, isActive: false });
            addSession(classId, { status: "CANCELLED" });
            addSession(otherId);
            addSession(classId, {
              startsAt: end,
              endsAt: new Date(+end + 3600_000),
            });
            addSession(otherId, {
              startsAt: end,
              endsAt: new Date(+end + 3600_000),
              status: "CANCELLED",
            });
            const pastStart = new Date(Date.now() - 86400_000);
            const pastEnd = new Date(+pastStart + 3600_000);
            addSession(classId, { startsAt: pastStart, endsAt: pastEnd });
            addSession(otherId, { startsAt: pastStart, endsAt: pastEnd });
          },
        ],
        [
          "adjacent intervals are allowed",
          200,
          () => {
            other.teacherId = newTeacher;
            addSchedule(classId);
            addSchedule(otherId, { startTime: "11:00", endTime: "12:00" });
            addSession(classId);
            addSession(otherId, {
              startsAt: end,
              endsAt: new Date(+end + 3600_000),
            });
          },
        ],
        [
          "inactive teacher",
          restoring ? 409 : 404,
          () => {
            teacherActive = false;
          },
        ],
      ];

      const label = restoring ? "restore" : "update";
      for (const [name, status, arrange] of cases) {
        await t.test(`${label}: ${name}`, async () => {
          reset();
          arrange();
          await patch(status);
          assert.equal(writes, status === 200 ? 1 : 0);
          if (status === 200) assert.equal(target.teacherId, newTeacher);
        });
      }

      await t.test(
        `${label}: authorization rejects teachers before writing`,
        async () => {
          reset();
          await patch(403, teacher);
          assert.equal(reads, 0);
          assert.equal(writes, 0);
        },
      );

      await t.test(`${label}: P2034 returns 409 and rolls back`, async () => {
        reset();
        serializationFailure = true;
        const json = await patch(409);
        assert.match(json.error.message, /Concurrent schedule change/);
        assert.equal(writes, 1);
      });

      await t.test(
        `${label}: teacher lock serialization failure returns 409 before writing`,
        async () => {
          reset();
          teacherLockFailure = true;
          const json = await patch(409);
          assert.match(json.error.message, /Concurrent schedule change/);
          assert.equal(writes, 0);
        },
      );

      if (restoring) {
        await t.test(
          "restore: repeated request returns the active class without writes or validation",
          async () => {
            reset();
            await patch(200);
            writes = 0;
            reads = 0;
            await patch(200);
            assert.equal(writes, 0);
            assert.equal(reads, 0);
          },
        );
        for (const [name, arrange] of [
          [
            "recurring schedules",
            () => {
              addSchedule(classId);
              addSchedule(classId);
            },
          ],
          [
            "dated sessions",
            () => {
              addSession(classId);
              addSession(classId);
            },
          ],
        ] as const) {
          await t.test(
            `restore: overlapping ${name} within the class`,
            async () => {
              reset();
              arrange();
              await patch(409);
              assert.equal(writes, 0);
            },
          );
        }
      } else {
        await t.test(
          "update: teacher-only change checks recurring schedules",
          async () => {
            reset();
            other.teacherId = newTeacher;
            addSchedule(classId);
            addSchedule(otherId);
            await patch(409, admin, { teacherId: newTeacher });
            assert.equal(writes, 0);
          },
        );

        await t.test(
          "update: room-only change checks upcoming sessions and can clear the fallback",
          async () => {
            reset();
            other.room = " b202 ";
            addSession(classId);
            addSession(otherId);
            await patch(409, admin, { room: "B202" });
            assert.equal(writes, 0);
            await patch(200, admin, { room: null });
            assert.equal(target.room, null);
            assert.equal(target.teacherId, oldTeacher);
          },
        );

        await t.test(
          "update: metadata changes skip schedule validation",
          async () => {
            reset();
            await patch(200, admin, { name: "Renamed class" });
            assert.equal(reads, 0);
            assert.equal(writes, 1);
          },
        );
      }
    }
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
