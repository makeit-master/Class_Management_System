import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { test } from "node:test";

process.env.AUTH_JWT_SECRET = "isolated-assessment-http-test-secret";
process.env.DATABASE_URL = "postgresql://unused:unused@127.0.0.1:1/unused";

const { app } = await import("../app.js");
const { getPrisma } = await import("../lib/prisma.js");
const { issueAccessToken } = await import("../auth/token.js");
const { Prisma } = await import("../../generated/prisma/client.js");

test("M22.2.1 assessment HTTP regression", async (t) => {
  const db = getPrisma();
  const classId = randomUUID();
  const otherClassId = randomUUID();
  const teacherId = randomUUID();
  const id = randomUUID();
  let archivedAt: Date | null = null;
  let grade: number | undefined;
  let assessment:
    | {
        id: string;
        classId: string;
        title: string;
        maxScore: InstanceType<typeof Prisma.Decimal>;
        weight: InstanceType<typeof Prisma.Decimal> | null;
      }
    | undefined;
  type Key = { id: string; classId: string };
  type Fields = { title?: string; maxScore?: number; weight?: number | null };
  const tx = {
    $queryRaw: async (
      sql: TemplateStringsArray,
      first: string,
      second?: string,
    ) => {
      if (sql.join("?").includes('FROM "Class"')) {
        assert.match(sql.join("?"), /FOR SHARE/);
        return first === classId || first === otherClassId
          ? [{ teacherId, archivedAt }]
          : [];
      }
      assert.match(sql.join("?"), /FOR UPDATE/);
      return assessment?.id === first && assessment.classId === second
        ? [{ id: first }]
        : [];
    },
    assessment: {
      findMany: async ({ where }: { where: { classId: string } }) =>
        assessment?.classId === where.classId ? [assessment] : [],
      findUnique: async ({ where }: { where: Key }) =>
        assessment?.classId === where.classId && assessment.id === where.id
          ? assessment
          : null,
      create: async ({
        data,
      }: {
        data: {
          classId: string;
          title: string;
          maxScore: number;
          weight?: number | null;
        };
      }) =>
        (assessment = {
          ...data,
          id,
          maxScore: new Prisma.Decimal(data.maxScore),
          weight: data.weight == null ? null : new Prisma.Decimal(data.weight),
        }),
      update: async ({ where, data }: { where: Key; data: Fields }) => {
        assert.ok(assessment);
        assert.deepEqual(where, { id, classId });
        if (data.title !== undefined) assessment.title = data.title;
        if (data.maxScore !== undefined)
          assessment.maxScore = new Prisma.Decimal(data.maxScore);
        if (data.weight !== undefined)
          assessment.weight =
            data.weight === null ? null : new Prisma.Decimal(data.weight);
        return assessment;
      },
      delete: async ({ where }: { where: Key }) => {
        assert.deepEqual(where, { id, classId });
        assessment = undefined;
      },
    },
    grade: {
      findFirst: async ({
        where,
      }: {
        where: { assessmentId: string; score?: { gt: number } };
      }) => {
        assert.equal(where.assessmentId, id);
        return grade !== undefined && (!where.score || grade > where.score.gt)
          ? { id: "grade" }
          : null;
      },
    },
  };
  function mock(target: object, key: string, implementation: unknown) {
    const methods = target as Record<string, unknown>;
    const original = methods[key];
    methods[key] = implementation;
    t.after(() => {
      methods[key] = original;
    });
  }
  mock(
    db,
    "$transaction",
    async (run: (client: typeof tx) => Promise<unknown>) => run(tx),
  );
  mock(db.user, "findUnique", async ({ where }: { where: { id: string } }) => ({
    id: where.id,
    isActive: true,
    registrationStatus: "APPROVED",
    role: where.id === "admin" ? "ADMIN" : "TEACHER",
    teacherProfile: ["admin", "no-profile"].includes(where.id)
      ? null
      : { id: where.id === "assigned" ? teacherId : "different-teacher" },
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
    noProfile: await issueAccessToken("no-profile", "TEACHER"),
  };
  const base = `http://127.0.0.1:${address.port}/api/classes`;
  const list = `/${classId}/assessments`;
  const item = `${list}/${id}`;
  const payload = { title: "  Quiz 1  ", maxScore: 10.25 };

  async function request(
    method: string,
    path: string,
    expected: number,
    actor: keyof typeof tokens | null = "admin",
    body?: unknown,
  ) {
    const response = await fetch(base + path, {
      method,
      headers: {
        ...(actor && { Authorization: `Bearer ${tokens[actor]}` }),
        "Content-Type": "application/json",
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const result = await response.json();
    assert.equal(response.status, expected, JSON.stringify(result));
    return result;
  }

  await t.test("class scope and request validation", async () => {
    await request("GET", list, 401, null);
    await request("GET", list, 403, "noProfile");
    await request("GET", list, 404, "other");
    await request("POST", list, 404, "other", payload);
    await request("GET", "/invalid/assessments", 400);
    for (const maxScore of [0, -1, 0.001, 1000000, "10", null]) {
      await request("POST", list, 400, "admin", { ...payload, maxScore });
    }
    await request("POST", list, 400, "admin", { ...payload, title: "  " });
    for (const weight of [0, -1, 0.001, 1000, "20"]) {
      await request("POST", list, 400, "admin", { ...payload, weight });
      await request("PATCH", item, 400, "admin", { weight });
    }
    await request("PATCH", item, 400, "admin", {});
    await request("PATCH", item, 400, "admin", { classId: otherClassId });
    assert.equal(assessment, undefined);
  });

  await t.test(
    "CRUD, class isolation, and protection of recorded grades",
    async () => {
      const created = await request("POST", list, 201, "assigned", {
        ...payload,
        weight: 20.25,
      });
      assert.equal(created.data.title, "Quiz 1");
      assert.equal(created.data.maxScore, "10.25");
      assert.equal(created.data.weight, "20.25");
      assert.equal((await request("GET", list, 200)).data[0].id, id);
      assert.equal((await request("GET", item, 200, "assigned")).data.id, id);
      const foreign = `/${otherClassId}/assessments/${id}`;
      await request("GET", foreign, 404);
      await request("PATCH", foreign, 404, "admin", { maxScore: 12 });
      await request("DELETE", foreign, 404);
      grade = 8.25;
      await request("PATCH", item, 409, "admin", { maxScore: 8.24 });
      const updated = await request("PATCH", item, 200, "admin", {
        maxScore: 8.25,
        title: "Quiz",
      });
      assert.equal(updated.data.maxScore, "8.25");
      assert.equal(updated.data.title, "Quiz");
      assert.equal(updated.data.weight, "20.25");
      await request("PATCH", item, 404, "other", { weight: 10 });
      assert.equal(
        (await request("PATCH", item, 200, "assigned", { weight: null })).data
          .weight,
        null,
      );
      grade = 0;
      await request("DELETE", item, 409, "assigned");
      archivedAt = new Date();
      await request("GET", list, 404);
      await request("POST", list, 409, "admin", payload);
      await request("PATCH", item, 409, "assigned", { title: "Archived" });
      await request("DELETE", item, 409);
      archivedAt = null;
      grade = undefined;
      await request("DELETE", item, 200, "assigned");
      await request("GET", item, 404);
    },
  );
});
