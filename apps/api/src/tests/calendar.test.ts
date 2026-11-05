import assert from "node:assert/strict";
import { once } from "node:events";
import test from "node:test";

// Never load credentials for a reachable database, even if .env contains production URLs.
process.env.AUTH_JWT_SECRET = "calendar-isolated-regression-secret-32-bytes";
process.env.DATABASE_URL = "postgresql://unused:unused@127.0.0.1:1/unused";
process.env.DIRECT_URL = process.env.DATABASE_URL;
const { app } = await import("../app.js");
const { getPrisma, disconnectPrisma } = await import("../lib/prisma.js");
const { issueAccessToken } = await import("../auth/token.js");

test("calendar HTTP regression with real authentication and isolated Prisma stubs", async (t) => {
  const db = getPrisma();
  // Prisma delegates are proxies; restore direct replacements explicitly.
  const restores: Array<() => void> = [];
  const mockMethod = (target: object, key: string, replacement: unknown) => {
    const delegate = target as Record<string, unknown>;
    const previous = delegate[key];
    delegate[key] = replacement;
    restores.push(() => { delegate[key] = previous; });
  };
  const classA = "00000000-0000-4000-8000-000000000001";
  const classB = "00000000-0000-4000-8000-000000000002";
  const users: Record<string, object> = {};
  for (const [id, role, teacherId] of [
    ["admin", "ADMIN", null], ["teacher", "TEACHER", "t1"],
    ["other", "TEACHER", "t2"], ["unassigned", "TEACHER", "t3"],
    ["missing-profile", "TEACHER", null],
  ]) users[id!] = { id, role, fullName: id, email: `${id}@test.invalid`,
    isActive: true, registrationStatus: "APPROVED",
    teacherProfile: teacherId ? { id: teacherId } : null };
  users.inactive = { ...users.admin, isActive: false };
  users.pending = { ...users.teacher, registrationStatus: "PENDING" };
  users.student = { ...users.teacher, role: "STUDENT" };
  const fixture = (
    id: string, start: string, end: string, classId = classA,
    teacherId = "t1", archivedAt: Date | null = null,
  ) => ({ id, classId, scheduleId: null, startsAt: new Date(start), endsAt: new Date(end),
    status: "SCHEDULED", class: { id: classId, name: id, subject: null, room: null, teacherId, archivedAt } });
  const rows = [
    fixture("left", "2026-11-01T08:00Z", "2026-11-01T09:30Z"),
    fixture("inside", "2026-11-01T09:15Z", "2026-11-01T09:45Z"),
    fixture("right", "2026-11-01T09:30Z", "2026-11-01T11:00Z"),
    fixture("enclosing", "2026-11-01T08:00Z", "2026-11-01T11:00Z"),
    fixture("touch-start", "2026-11-01T08:00Z", "2026-11-01T09:00Z"),
    fixture("touch-end", "2026-11-01T10:00Z", "2026-11-01T11:00Z"),
    fixture("other-class", "2026-11-01T09:00Z", "2026-11-01T10:00Z", classB, "t2"),
    fixture("archived", "2026-11-01T09:00Z", "2026-11-01T10:00Z", classA, "t1", new Date()),
  ];
  type Where = { classId?: string; startsAt: { lt: Date }; endsAt: { gt: Date };
    class: { archivedAt: null; teacherId?: string } };
  let reads = 0;
  const filtered = (where: Where) => {
    reads++;
    assert.equal(where.class.archivedAt, null);
    return rows.filter(row => (!where.classId || row.classId === where.classId) &&
      row.startsAt < where.startsAt.lt && row.endsAt > where.endsAt.gt &&
      row.class.archivedAt === null && (!where.class.teacherId || row.class.teacherId === where.class.teacherId));
  };
  mockMethod(db.user, "findUnique", async ({ where }: { where: { id: string } }) => users[where.id] ?? null);
  mockMethod(db.classSession, "findMany", async (args: { where: Where; skip: number; take: number; orderBy: unknown; select: unknown }) => {
    assert.deepEqual(args.orderBy, [{ startsAt: "asc" }, { id: "asc" }]);
    assert.ok(args.select);
    return filtered(args.where).sort((a,b) => a.startsAt.getTime() - b.startsAt.getTime() || a.id.localeCompare(b.id))
      .slice(args.skip, args.skip + args.take);
  });
  mockMethod(db.classSession, "count", async ({ where }: { where: Where }) => filtered(where).length);
  const server = app.listen(0, "127.0.0.1");
  try {
    await once(server, "listening");
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const base = `http://127.0.0.1:${address.port}/api/calendar/sessions`;
    const range = { from: "2026-11-01T09:00:00Z", to: "2026-11-01T10:00:00Z" };
    const request = async (params: Record<string,string> = range, user: string | null = "admin", token?: string) => {
      const response = await fetch(`${base}?${new URLSearchParams(params)}`, {
        headers: user ? { authorization: `Bearer ${token ?? await issueAccessToken(user, user === "admin" ? "ADMIN" : "TEACHER")}` } : {},
      });
      return { status: response.status, body: await response.json() };
    };
    await t.test("authentication and teacher profile", async () => {
      assert.equal((await request(range, null)).status, 401);
      assert.equal((await request(range, "admin", "invalid")).status, 401);
      for (const user of ["deleted", "inactive", "pending", "student"])
        assert.equal((await request(range, user)).status, 401);
      assert.equal((await request(range, "missing-profile")).status, 403);
    });
    await t.test("ADMIN overlap boundaries and archived classes", async () => {
      const { status, body } = await request();
      assert.equal(status, 200);
      assert.deepEqual(body.data.items.map((r: {id:string}) => r.id), ["enclosing", "left", "other-class", "inside", "right"]);
      assert.equal(body.data.pagination.total, 5);
    });
    await t.test("TEACHER isolation including explicit foreign class and no assignments", async () => {
      assert.equal((await request(range, "teacher")).body.data.pagination.total, 4);
      assert.equal((await request(range, "other")).body.data.pagination.total, 1);
      for (const [user, params] of [["teacher", { ...range, classId: classB }], ["unassigned", range]] as const) {
        const result = await request(params, user);
        assert.equal(result.status, 200);
        assert.deepEqual(result.body.data.items, []);
      }
      assert.equal((await request({...range, classId: classB})).body.data.pagination.total, 1);
    });
    await t.test("pagination is stable and empty pages preserve total", async () => {
      const ids: string[] = [];
      for (let page = 1; page <= 6; page++) {
        const { body } = await request({ ...range, page: String(page), limit: "1" });
        assert.deepEqual(body.data.pagination, { page, limit: 1, total: 5, totalPages: 5 });
        ids.push(...body.data.items.map((r: {id:string}) => r.id));
      }
      assert.equal(new Set(ids).size, 5);
      assert.equal(ids.length, 5);
    });
    await t.test("offset timestamps identify the same instants", async () => {
      const utc = await request();
      const local = await request({ from: "2026-11-01T16:00:00+07:00", to: "2026-11-01T17:00:00+07:00" });
      assert.deepEqual(local, utc);
    });
    await t.test("invalid queries return 400 before session reads", async () => {
      const before = reads;
      const invalid = [ { to: range.to }, { ...range, from: range.to },
        { ...range, from: "2026-11-02T09:00:00Z" },
        { ...range, to: "2026-12-16T09:00:00.001Z" },
        { ...range, classId: "bad" }, { ...range, from: "2026-02-30T09:00:00Z" },
        { ...range, from: "2026-11-01T09:00:00" }, { ...range, extra: "1" },
        ...["0", "-1", "201", "1.5", "NaN", "", "Infinity"].map(limit => ({...range, limit})),
        ...["0", "1.5", "9007199254740992", "2147483647"].map(page => ({...range, page})),
      ];
      for (const params of invalid) assert.equal((await request(params)).status, 400, JSON.stringify(params));
      const repeated = await fetch(`${base}?${new URLSearchParams(range)}&limit=1&limit=2`, {
        headers: {authorization: `Bearer ${await issueAccessToken("admin", "ADMIN")}`},
      });
      assert.equal(repeated.status, 400);
      assert.equal(reads, before);
      assert.equal((await request({...range, to: "2026-12-16T09:00:00Z"})).status, 200);
    });
    await t.test("database failure follows error handler", async () => {
      mockMethod(db.classSession, "count", async () => { throw new Error("isolated database failure"); });
      assert.equal((await request()).status, 500);
    });
  } finally {
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    for (const restore of restores.reverse()) restore();
    await disconnectPrisma();
  }
});
