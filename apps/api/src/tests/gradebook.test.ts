import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { test } from "node:test";

process.env.AUTH_JWT_SECRET = "isolated-gradebook-http-test-secret";
process.env.DATABASE_URL = "postgresql://unused:unused@127.0.0.1:1/unused";

const { app } = await import("../app.js");
const { issueAccessToken } = await import("../auth/token.js");
const { getPrisma } = await import("../lib/prisma.js");
const { Prisma } = await import("../../generated/prisma/client.js");

test("M22 gradebook HTTP scope, batch validation and history", async (t) => {
  const classId = randomUUID();
  const assessmentId = randomUUID();
  const enrollmentId = randomUUID();
  const secondId = randomUUID();
  const teacherId = randomUUID();
  const column = {
    id: assessmentId,
    title: "Quiz",
    maxScore: new Prisma.Decimal("10.25"),
    weight: null,
  };
  type Column = Omit<typeof column, "weight"> & {
    weight: typeof column.maxScore | null;
  };
  let columns: Column[] = [column];
  let extraGrades: { assessmentId: string; score: string }[] = [];
  const scores = new Map<string, string>();
  let classArchived = false;
  let studentArchived = false;
  let dropped = false;
  let failWrite = false;
  const tx = {
    $queryRaw: async (
      parts: TemplateStringsArray,
      scopedClass: string,
      ids?: { values: string[] },
    ) => {
      const sql = parts.join("?");
      assert.equal(scopedClass, classId);
      if (sql.includes('FROM "Class"')) {
        assert.match(sql, /FOR SHARE/);
        return [{ teacherId, archivedAt: classArchived ? new Date() : null }];
      }
      assert.ok(ids);
      if (sql.includes('FROM "Assessment"')) {
        assert.match(sql, /ORDER BY "id" FOR UPDATE/);
        return ids.values.includes(assessmentId) ? [column] : [];
      }
      assert.match(sql, /FROM "Enrollment"/);
      assert.match(sql, /FOR SHARE OF e, s/);
      return ids.values
        .filter((id) => id === enrollmentId || id === secondId)
        .map((id) => ({
          id,
          status: dropped ? "DROPPED" : "ACTIVE",
          archivedAt: studentArchived ? new Date() : null,
        }));
    },
    assessment: {
      findMany: async ({ where }: { where: { classId: string } }) => {
        assert.equal(where.classId, classId);
        return columns;
      },
    },
    enrollment: {
      findMany: async ({
        where,
        select,
      }: {
        where: { classId: string };
        select: { grades: { where: { assessmentId: { in: string[] } } } };
      }) => {
        assert.equal(where.classId, classId);
        assert.deepEqual(
          select.grades.where.assessmentId.in,
          columns.map(({ id }) => id),
        );
        return [enrollmentId, secondId].map((id) => ({
          id,
          status: dropped ? "DROPPED" : "ACTIVE",
          student: {
            fullName: "Test Student",
            studentCode: "ST1",
            archivedAt: studentArchived ? new Date() : null,
          },
          grades: [
            ...(scores.has(id)
              ? [{ assessmentId, score: scores.get(id) }]
              : []),
            ...(id === enrollmentId ? extraGrades : []),
          ],
        }));
      },
    },
    grade: {
      upsert: async ({
        where,
        create,
        update,
      }: {
        where: {
          enrollmentId_assessmentId: {
            enrollmentId: string;
            assessmentId: string;
          };
        };
        create: { enrollmentId: string; assessmentId: string; score: number };
        update: { score: number };
      }) => {
        const key = where.enrollmentId_assessmentId;
        assert.deepEqual(create, { ...key, score: update.score });
        if (failWrite && key.enrollmentId === secondId)
          throw new Error("Simulated write failure");
        const score = String(update.score);
        scores.set(key.enrollmentId, score);
        return { ...key, score };
      },
    },
  };

  const db = getPrisma();
  const mock = (target: object, key: string, replacement: unknown) => {
    const object = target as Record<string, unknown>;
    const original = object[key];
    object[key] = replacement;
    t.after(() => {
      object[key] = original;
    });
  };
  mock(
    db,
    "$transaction",
    async (run: (client: typeof tx) => Promise<unknown>, options: unknown) => {
      assert.deepEqual(options, {
        isolationLevel: "ReadCommitted",
        timeout: 15_000,
      });
      const before = new Map(scores);
      try {
        return await run(tx);
      } catch (error) {
        scores.clear();
        for (const [id, score] of before) scores.set(id, score);
        throw error;
      }
    },
  );
  mock(db.user, "findUnique", async ({ where }: { where: { id: string } }) => ({
    id: where.id,
    isActive: true,
    registrationStatus: "APPROVED",
    role: where.id === "admin" ? "ADMIN" : "TEACHER",
    teacherProfile: {
      id: where.id === "assigned" ? teacherId : "other-teacher",
    },
  }));
  const server = app.listen(0, "127.0.0.1");
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const tokens = {
    admin: await issueAccessToken("admin", "ADMIN"),
    assigned: await issueAccessToken("assigned", "TEACHER"),
    other: await issueAccessToken("other", "TEACHER"),
  };
  const base = `http://127.0.0.1:${address.port}/api/classes/${classId}/gradebook`;
  async function request(
    status: number,
    actor: keyof typeof tokens,
    edits?: unknown[],
  ) {
    const response = await fetch(edits ? `${base}/grades` : base, {
      method: edits ? "PUT" : "GET",
      headers: {
        Authorization: `Bearer ${tokens[actor]}`,
        "Content-Type": "application/json",
      },
      body: edits ? JSON.stringify({ edits }) : undefined,
    });
    const result = await response.json();
    assert.equal(response.status, status, JSON.stringify(result));
    return result.data;
  }

  const edit = { assessmentId, enrollmentId, score: 0 };
  const second = { ...edit, enrollmentId: secondId, score: 10.25 };
  await t.test(
    "rejects cross-class IDs, duplicate cells and invalid scores before writing",
    async () => {
      await request(404, "other");
      await request(404, "other", [edit]);
      await request(400, "admin", [edit, edit]);
      for (const score of [-1, 0.001, 10.26, null]) {
        await request(400, "admin", [edit, { ...second, score }]);
      }
      await request(404, "admin", [
        edit,
        { ...second, assessmentId: randomUUID() },
      ]);
      await request(404, "admin", [
        edit,
        { ...second, enrollmentId: randomUUID() },
      ]);
      assert.equal(scores.size, 0);
    },
  );
  await t.test(
    "rolls back a failed batch, saves zero and maximum, and preserves inactive grades",
    async () => {
      assert.deepEqual(
        (await request(200, "assigned")).enrollments[0].grades,
        [],
      );
      failWrite = true;
      await request(500, "admin", [edit, second]);
      assert.equal(scores.size, 0);
      failWrite = false;
      const saved = await request(200, "assigned", [edit, second]);
      assert.deepEqual(
        saved.map((row: { score: string }) => row.score),
        ["0", "10.25"],
      );
      dropped = true;
      await request(409, "admin", [{ ...edit, score: 8 }]);
      const history = (await request(200, "assigned")).enrollments[0];
      assert.equal(history.status, "DROPPED");
      assert.equal(history.grades[0].score, "0");
      assert.equal(history.average, "0.00");
      dropped = false;
      studentArchived = true;
      await request(409, "admin", [edit]);
      studentArchived = false;
      classArchived = true;
      await request(404, "admin");
      await request(409, "assigned", [edit]);
      classArchived = false;
      await request(200, "admin", [{ ...edit, score: 8 }]);
      assert.equal(scores.get(enrollmentId), "8");
      assert.equal(scores.size, 2);
    },
  );
  await t.test(
    "normalizes scales, renormalizes partial scores and reports incomplete weights",
    async () => {
      const project = randomUUID();
      const exam = randomUUID();
      const decimal = (value: number) => new Prisma.Decimal(value);
      columns = [
        { ...column, maxScore: decimal(10), weight: decimal(20) },
        {
          id: project,
          title: "Project",
          maxScore: decimal(100),
          weight: decimal(30),
        },
        { id: exam, title: "Exam", maxScore: decimal(10), weight: decimal(50) },
      ];
      scores.delete(secondId);
      extraGrades = [
        { assessmentId: project, score: "75" },
        { assessmentId: exam, score: "9" },
      ];
      const read = async (mode: string, average: string | null) => {
        const result = await request(200, "assigned");
        assert.equal(result.weightMode, mode);
        assert.equal(result.enrollments[0].average, average);
        assert.equal(result.enrollments[1].average, null);
      };
      await read("weighted", "8.35");
      extraGrades.pop();
      await read("weighted", "7.70");
      scores.set(enrollmentId, "0");
      await read("weighted", "4.50");
      columns[0].weight = null;
      await read("incomplete", null);
      columns[0].weight = decimal(0);
      await read("incomplete", null);
      columns = columns.map((item) => ({ ...item, weight: null }));
      studentArchived = true;
      await read("equal", "3.75");
    },
  );
});
