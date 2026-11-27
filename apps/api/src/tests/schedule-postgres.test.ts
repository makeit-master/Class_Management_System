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
    t.after(disconnectPrisma);

    const server = app.listen(0, "127.0.0.1");
    t.after(
      () => new Promise<void>((resolve) => server.close(() => resolve())),
    );
    await once(server, "listening");
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const { port } = address;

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
        const response = await fetch(
          `http://127.0.0.1:${port}/api/classes/${path}`,
          {
            method,
            headers: {
              authorization: `Bearer ${token}`,
              "content-type": "application/json",
            },
            body: JSON.stringify(data),
          },
        );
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
            request("POST", `${first}/schedules`, monday),
            request("POST", `${second}/schedules`, {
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
            request("POST", `${other}/schedules`, tuesday),
            request("PATCH", target, { teacherId: teacherB }),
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
    } finally {
      // Each operation is scoped to rows allocated by this test run.
      await db.$transaction([
        db.schedule.deleteMany({ where: { classId: { in: classIds } } }),
        db.class.deleteMany({ where: { id: { in: classIds } } }),
        db.teacher.deleteMany({ where: { id: { in: teacherIds } } }),
        db.user.deleteMany({ where: { id: { in: userIds } } }),
      ]);
    }
  },
);
