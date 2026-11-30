import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { test } from "node:test";

process.env.DATABASE_URL = "postgresql://unused:unused@127.0.0.1:1/unused";
process.env.AUTH_JWT_SECRET = "isolated-evaluation-http-test-secret";

const { app } = await import("../app.js");
const { getPrisma } = await import("../lib/prisma.js");
const { issueAccessToken } = await import("../auth/token.js");
const { Prisma } = await import("../../generated/prisma/client.js");

test("M23 scoped history and append-only corrections", async (t) => {
  const [classId, enrollmentId, teacherId, sessionId, periodId] = Array.from(
    { length: 5 },
    randomUUID,
  );
  const startsAt = new Date("2026-11-30T09:00:00Z");
  const period = {
    id: periodId,
    startedAt: new Date("2026-11-01T09:00:00Z"),
    endedAt: null,
  };
  type Entry = Omit<
    import("../../generated/prisma/client.js").Prisma.EvaluationEntryUncheckedCreateInput,
    "points"
  > & {
    points: InstanceType<typeof Prisma.Decimal> | null;
  };
  const entries = new Map<string, Entry>();
  let classArchived = false;
  let studentArchived = false;
  let dropped = false;
  let covered = true;
  let failWrite = false;
  const tx = {
    $queryRaw: async (
      parts: TemplateStringsArray,
      scope: string,
      id?: string,
    ) => {
      const sql = parts.join("?");
      if (scope !== classId) return [];
      if (sql.includes('FROM "Class"')) {
        assert.match(sql, /FOR SHARE/);
        return [{ teacherId, archivedAt: classArchived ? startsAt : null }];
      }
      if (sql.includes('FROM "ClassSession"')) {
        assert.match(sql, /COMPLETED'[\s\S]*FOR SHARE/);
        return id === sessionId ? [{ startsAt }] : [];
      }
      assert.match(sql, /FOR NO KEY UPDATE OF e FOR SHARE OF s/);
      return id === enrollmentId
        ? [
            {
              status: dropped ? "DROPPED" : "ACTIVE",
              archivedAt: studentArchived ? startsAt : null,
            },
          ]
        : [];
    },
    enrollment: {
      findUnique: async ({
        where,
      }: {
        where: { id: string; classId: string };
      }) =>
        where.id === enrollmentId && where.classId === classId
          ? {
              status: dropped ? "DROPPED" : "ACTIVE",
              student: { archivedAt: studentArchived ? startsAt : null },
              periods: [period],
            }
          : null,
    },
    enrollmentPeriod: {
      findFirst: async ({
        where,
      }: {
        where: { id?: string; enrollmentId: string; OR?: unknown[] };
      }) => {
        assert.equal(where.enrollmentId, enrollmentId);
        if (where.id) return where.id === periodId ? period : null;
        assert.deepEqual(where.OR, [
          { endedAt: null },
          { endedAt: { gt: startsAt } },
        ]);
        return covered ? period : null;
      },
    },
    evaluationEntry: {
      findMany: async ({ where }: { where: { enrollmentId: string } }) => {
        assert.equal(where.enrollmentId, enrollmentId);
        return Array.from(entries.values()).reverse();
      },
      findUnique: async ({
        where,
      }: {
        where: { enrollmentId_id: { enrollmentId: string; id: string } };
      }) => {
        assert.equal(where.enrollmentId_id.enrollmentId, enrollmentId);
        const entry = entries.get(where.enrollmentId_id.id);
        if (!entry) return null;
        return {
          ...entry,
          reversedBy: Array.from(entries.values()).find(
            (candidate) => candidate.reversesId === entry.id,
          ),
        };
      },
      create: async ({
        data,
      }: {
        data: Omit<Entry, "points"> & { points: string | null };
      }) => {
        if (failWrite) throw new Error("Simulated M23 write failure");
        assert.equal(data.enrollmentId, enrollmentId);
        assert.ok(!entries.has(data.id));
        const entry = {
          ...data,
          points: data.points === null ? null : new Prisma.Decimal(data.points),
        };
        entries.set(data.id, entry);
        return entry;
      },
    },
  };

  function mock(target: object, key: string, replacement: unknown) {
    const object = target as Record<string, unknown>;
    const original = object[key];
    object[key] = replacement;
    t.after(() => { object[key] = original; });
  }

  const db = getPrisma();
  mock(
    db,
    "$transaction",
    async (run: (client: typeof tx) => Promise<unknown>) => run(tx),
  );
  mock(
    db.user,
    "findUnique",
    async ({ where }: { where: { id: string } }) => ({
      id: where.id,
      fullName: `User ${where.id}`,
      isActive: true,
      registrationStatus: "APPROVED",
      role: where.id === "admin" ? "ADMIN" : "TEACHER",
      teacherProfile: {
        id: where.id === "assigned" ? teacherId : "other-teacher",
      },
    }),
  );
  const server = app.listen(0, "127.0.0.1");
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const base = `http://127.0.0.1:${address.port}/api/classes/${classId}/evaluations`;
  const tokens = {
    admin: await issueAccessToken("admin", "ADMIN"),
    assigned: await issueAccessToken("assigned", "TEACHER"),
    other: await issueAccessToken("other", "TEACHER"),
  };

  async function request(
    expected: number,
    actor: keyof typeof tokens | null,
    body?: unknown,
    id: string = randomUUID(),
    enrollment = enrollmentId,
  ) {
    const response = await fetch(
      `${base}/${enrollment}${body ? `/entries/${id}` : ""}`,
      {
        method: body ? "PUT" : "GET",
        headers: {
          ...(actor && { Authorization: `Bearer ${tokens[actor]}` }),
          "Content-Type": "application/json",
        },
        body: body ? JSON.stringify(body) : undefined,
      },
    );
    const result = await response.json();
    assert.equal(response.status, expected, JSON.stringify(result));
    return result.data;
  }

  const note = { kind: "EVALUATION", text: "  Improved participation  " };
  await t.test(
    "enforces authentication, class/enrollment scope and record validation",
    async () => {
      await request(401, null);
      await request(404, "other");
      await request(404, "other", note);
      await request(404, "admin", undefined, randomUUID(), randomUUID());
      await request(404, "admin", note, randomUUID(), randomUUID());
      await request(400, "admin", { ...note, sessionId, periodId });
      await request(400, "admin", { ...note, text: " " });
      await request(400, "admin", { ...note, actorId: "spoofed" });
      for (const points of [
        "0",
        "-1",
        "1e3",
        2,
        "1.1234567890123456789012345678901",
      ]) {
        await request(400, "admin", { kind: "BONUS", text: "Helped", points });
      }
      assert.equal(entries.size, 0);
    },
  );

  await t.test(
    "records general, completed session and enrollment period notes",
    async () => {
      const general = await request(200, "assigned", note);
      assert.equal(general.text, "Improved participation");
      assert.equal(general.actorId, "assigned");
      assert.equal(general.actorName, "User assigned");
      await request(404, "admin", { ...note, periodId: randomUUID() });
      await request(404, "admin", { ...note, sessionId: randomUUID() });
      covered = false;
      await request(409, "admin", { ...note, sessionId });
      covered = true;
      const sessionEntry = await request(200, "assigned", {
        ...note,
        sessionId,
      });
      assert.equal(sessionEntry.sessionStartsAt, startsAt.toISOString());
      const periodEntry = await request(200, "admin", { ...note, periodId });
      assert.equal(periodEntry.periodStartedAt, period.startedAt.toISOString());
    },
  );

  await t.test(
    "totals exact points and excludes reversals while preserving actor, reason and original",
    async () => {
      const award = { kind: "BONUS", text: "Helped a peer", points: "0.10" };
      const first = await request(200, "admin", award);
      await request(200, "admin", { ...award, points: "0.1" }, first.id);
      await request(409, "assigned", award, first.id);
      await request(409, "admin", { ...award, points: "0.2" }, first.id);
      await request(200, "assigned", { ...award, points: "0.2" });
      assert.equal((await request(200, "assigned")).bonusTotal, "0.3");
      const correction = {
        kind: "REVERSAL",
        text: "Award recorded for wrong student",
        reversesId: first.id,
      };
      await request(404, "assigned", {
        ...correction,
        reversesId: randomUUID(),
      });
      const reversal = await request(200, "assigned", correction);
      await request(200, "assigned", correction, reversal.id);
      await request(409, "admin", correction);
      await request(409, "admin", { ...correction, reversesId: reversal.id });
      const history = await request(200, "admin");
      assert.equal(history.bonusTotal, "0.2");
      assert.equal(history.entries.length, 6);
      assert.ok(
        history.entries.some(
          (row: Entry) =>
            row.id === first.id &&
            row.actorId === "admin" &&
            row.text === award.text,
        ),
      );
      assert.ok(
        history.entries.some(
          (row: Entry) =>
            row.id === reversal.id &&
            row.actorId === "assigned" &&
            row.text === correction.text,
        ),
      );
    },
  );

  await t.test(
    "protects dropped and archived records and supports safe retry after a failed write",
    async () => {
      dropped = true;
      assert.equal((await request(200, "assigned")).writable, false);
      await request(409, "admin", note);
      dropped = false;
      studentArchived = true;
      assert.equal((await request(200, "admin")).writable, false);
      await request(409, "assigned", note);
      studentArchived = false;
      classArchived = true;
      await request(404, "admin");
      await request(409, "admin", note);
      classArchived = false;
      const id = randomUUID();
      failWrite = true;
      await request(500, "admin", note, id);
      assert.equal(entries.has(id), false);
      failWrite = false;
      await request(200, "admin", note, id);
    },
  );
});
