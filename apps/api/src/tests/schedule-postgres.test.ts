import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { test } from "node:test";

const optedIn = process.env.RUN_SCHEDULE_DB_TESTS === "1";

function getLocalTestUrl(): string {
  const raw = process.env.SCHEDULE_TEST_DATABASE_URL;
  const url = URL.canParse(raw ?? "") ? new URL(raw!) : null;
  if (
    !url ||
    !["postgres:", "postgresql:"].includes(url.protocol) ||
    !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) ||
    !/^\/[a-zA-Z0-9_]+_test$/.test(url.pathname) ||
    url.search ||
    url.hash
  ) {
    throw new Error(
      "SCHEDULE_TEST_DATABASE_URL must point to a local PostgreSQL *_test database without URL options.",
    );
  }
  return url.href;
}

test(
  "M21.5 PostgreSQL schedule concurrency",
  {
    skip:
      !optedIn &&
      "Requires explicit opt-in and a pre-provisioned local PostgreSQL *_test database",
  },
  async (t) => {
    process.env.DATABASE_URL = getLocalTestUrl();
    process.env.AUTH_JWT_SECRET = "isolated-postgres-schedule-test-secret";
    const { app } = await import("../app.js");
    const { disconnectPrisma, getPrisma } = await import("../lib/prisma.js");
    const { issueAccessToken } = await import("../auth/token.js");
    const db = getPrisma();
    const server = app.listen(0, "127.0.0.1");
    t.after(async () => {
      try {
        await new Promise<void>((resolve) => server.close(() => resolve()));
      } finally {
        await disconnectPrisma();
      }
    });
    await once(server, "listening");
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const { port } = address;
    const readiness = await fetch(`http://127.0.0.1:${port}/api/health/ready`);
    assert.equal(readiness.status, 200);
    assert.deepEqual(await readiness.json(), { status: "ready" });

    const adminId = randomUUID();
    const userIds = [adminId];
    const teacherIds: string[] = [];
    const classIds: string[] = [];
    try {
      await db.user.create({
        data: {
          id: adminId,
          role: "ADMIN",
          email: `${adminId}@test.invalid`,
          fullName: "Schedule DB test",
        },
      });

      async function addTeacher() {
        const userId = randomUUID();
        const teacherId = randomUUID();
        await db.teacher.create({
          data: {
            id: teacherId,
            user: {
              create: {
                id: userId,
                role: "TEACHER",
                email: `${userId}@test.invalid`,
                fullName: "Test Teacher",
              },
            },
          },
        });
        userIds.push(userId);
        teacherIds.push(teacherId);
        return teacherId;
      }

      async function addClass(teacherId: string) {
        const row = await db.class.create({
          data: { name: "Schedule concurrency test", teacherId },
        });
        classIds.push(row.id);
        return row.id;
      }

      const teacherA = await addTeacher();
      const teacherB = await addTeacher();
      const token = await issueAccessToken(adminId, "ADMIN");

      async function request(method: string, path: string, data: object) {
        const response = await fetch(`http://127.0.0.1:${port}/api/${path}`, {
          method,
          headers: {
            authorization: `Bearer ${token}`,
            "content-type": "application/json",
          },
          body: JSON.stringify(data),
        });
        await response.arrayBuffer();
        return response.status;
      }

      const monday = { dayOfWeek: 1, startTime: "10:00", endTime: "11:00" };
      const tuesday = { ...monday, dayOfWeek: 2 };

      await t.test(
        "simultaneous overlapping creates persist one recurring schedule",
        async () => {
          const first = await addClass(teacherA);
          const second = await addClass(teacherA);
          const statuses = await Promise.all([
            request("POST", `classes/${first}/schedules`, monday),
            request("POST", `classes/${second}/schedules`, {
              ...monday,
              startTime: "10:15",
            }),
          ]);
          assert.deepEqual(statuses.sort(), [201, 409]);
          assert.equal(
            await db.schedule.count({
              where: { classId: { in: [first, second] } },
            }),
            1,
          );
        },
      );

      await t.test(
        "schedule creation races a class teacher reassignment",
        async () => {
          const target = await addClass(teacherA);
          const other = await addClass(teacherB);
          await db.schedule.create({ data: { classId: target, ...tuesday } });
          const [createStatus, updateStatus] = await Promise.all([
            request("POST", `classes/${other}/schedules`, tuesday),
            request("PATCH", `classes/${target}`, { teacherId: teacherB }),
          ]);

          assert.ok(
            (createStatus === 201 && updateStatus === 409) ||
              (createStatus === 409 && updateStatus === 200),
            `Expected one success and one 409, got create=${createStatus}, update=${updateStatus}`,
          );
          assert.equal(
            await db.schedule.count({ where: { classId: other } }),
            Number(createStatus === 201),
          );
          const persisted = await db.class.findUniqueOrThrow({
            where: { id: target },
          });
          assert.equal(
            persisted.teacherId,
            updateStatus === 200 ? teacherB : teacherA,
          );
        },
      );

      await t.test(
        "overlapping session creates persist one scheduled session",
        async () => {
          const first = await addClass(teacherA);
          const second = await addClass(teacherA);
          const firstSlot = {
            startsAt: "2035-01-01T10:00:00+07:00",
            endsAt: "2035-01-01T11:00:00+07:00",
          };
          const secondSlot = {
            startsAt: "2035-01-01T10:15:00+07:00",
            endsAt: "2035-01-01T11:15:00+07:00",
          };
          const ids = [first, second];
          const [firstStatus, secondStatus] = await Promise.all([
            request("POST", `classes/${first}/sessions`, firstSlot),
            request("POST", `classes/${second}/sessions`, secondSlot),
          ]);
          assert.deepEqual([firstStatus, secondStatus].sort(), [201, 409]);
          const rows = await db.classSession.findMany({
            where: { classId: { in: ids } },
          });
          assert.equal(rows.length, 1);
          const winningSlot = firstStatus === 201 ? firstSlot : secondSlot;
          assert.equal(rows[0].classId, firstStatus === 201 ? first : second);
          assert.equal(rows[0].status, "SCHEDULED");
          assert.deepEqual(rows[0].startsAt, new Date(winningSlot.startsAt));
          assert.deepEqual(rows[0].endsAt, new Date(winningSlot.endsAt));
        },
      );

      await t.test("manual session create races generation", async () => {
        const manual = await addClass(teacherB);
        const generated = await addClass(teacherB);
        const date = "2035-01-08";
        const schedule = await db.schedule.create({
          data: { ...monday, classId: generated },
        });
        const [manualStatus, generatedStatus] = await Promise.all([
          request("POST", `classes/${manual}/sessions`, {
            startsAt: `${date}T10:15:00+07:00`,
            endsAt: `${date}T11:15:00+07:00`,
          }),
          request("POST", `classes/${generated}/sessions/generate`, {
            from: date,
            to: date,
            dryRun: false,
          }),
        ]);
        assert.deepEqual([manualStatus, generatedStatus].sort(), [201, 409]);
        const rows = await db.classSession.findMany({
          where: { classId: { in: [manual, generated] } },
        });
        assert.equal(rows.length, 1);
        assert.equal(rows[0].status, "SCHEDULED");
        assert.equal(
          rows[0].classId,
          manualStatus === 201 ? manual : generated,
        );
        assert.equal(
          rows[0].scheduleId,
          manualStatus === 201 ? null : schedule.id,
        );
      });

      await t.test("session create races a session reschedule", async () => {
        const manual = await addClass(teacherA);
        const target = await addClass(teacherA);
        const original = {
          startsAt: new Date("2035-01-15T08:00:00+07:00"),
          endsAt: new Date("2035-01-15T09:00:00+07:00"),
        };
        const slot = {
          startsAt: "2035-01-15T10:00:00+07:00",
          endsAt: "2035-01-15T11:00:00+07:00",
        };
        const session = await db.classSession.create({
          data: { classId: target, ...original },
        });
        const [createStatus, updateStatus] = await Promise.all([
          request("POST", `classes/${manual}/sessions`, slot),
          request("PATCH", `sessions/${session.id}`, slot),
        ]);
        assert.ok(
          (createStatus === 201 && updateStatus === 409) ||
            (createStatus === 409 && updateStatus === 200),
          `Expected one success and one 409, got create=${createStatus}, update=${updateStatus}`,
        );
        assert.equal(
          await db.classSession.count({ where: { classId: manual } }),
          Number(createStatus === 201),
        );
        const persisted = await db.classSession.findUniqueOrThrow({
          where: { id: session.id },
        });
        assert.equal(persisted.status, "SCHEDULED");
        assert.deepEqual(
          persisted.startsAt,
          updateStatus === 200 ? new Date(slot.startsAt) : original.startsAt,
        );
        assert.deepEqual(
          persisted.endsAt,
          updateStatus === 200 ? new Date(slot.endsAt) : original.endsAt,
        );
      });
    } finally {
      // Each operation is scoped to rows allocated by this test run.
      await db.$transaction([
        db.classSession.deleteMany({ where: { classId: { in: classIds } } }),
        db.schedule.deleteMany({ where: { classId: { in: classIds } } }),
        db.class.deleteMany({ where: { id: { in: classIds } } }),
        db.teacher.deleteMany({ where: { id: { in: teacherIds } } }),
        db.user.deleteMany({ where: { id: { in: userIds } } }),
      ]);
    }
  },
);
