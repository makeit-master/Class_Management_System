import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { test } from "node:test";

process.env.DATABASE_URL = "postgresql://unused:unused@127.0.0.1:1/unused";
process.env.AUTH_JWT_SECRET = "isolated-free-trial-http-test-secret";

const { app } = await import("../app.js");
const { getPrisma } = await import("../lib/prisma.js");
const { issueAccessToken } = await import("../auth/token.js");

test("M24.3 free trial management, authorization, limits, and session/attendance guards", async (t) => {
  const [
    classId,
    otherClassId,
    teacherId,
    otherTeacherId,
    adminUserId,
    teacherUserId,
    otherTeacherUserId,
    studentId,
    enrollmentId,
    session1Id,
    session2Id,
    cancelledSessionId,
    outsidePeriodSessionId,
  ] = Array.from({ length: 13 }, randomUUID);

  type TrialRecord = {
    id: string;
    enrollmentId: string;
    classId: string;
    sessionId: string;
    reason: string;
    isOverride: boolean;
    createdById: string;
    createdAt: Date;
    revokedById: string | null;
    revokedAt: Date | null;
    revocationReason: string | null;
  };

  type SessionRecord = {
    id: string;
    classId: string;
    scheduleId: string | null;
    startsAt: Date;
    endsAt: Date;
    status: "SCHEDULED" | "COMPLETED" | "CANCELLED";
  };

  const sessions = new Map<string, SessionRecord>([
    [
      session1Id,
      {
        id: session1Id,
        classId,
        scheduleId: null,
        startsAt: new Date("2026-11-10T09:00:00Z"),
        endsAt: new Date("2026-11-10T10:30:00Z"),
        status: "SCHEDULED",
      },
    ],
    [
      session2Id,
      {
        id: session2Id,
        classId,
        scheduleId: null,
        startsAt: new Date("2026-11-17T09:00:00Z"),
        endsAt: new Date("2026-11-17T10:30:00Z"),
        status: "SCHEDULED",
      },
    ],
    [
      cancelledSessionId,
      {
        id: cancelledSessionId,
        classId,
        scheduleId: null,
        startsAt: new Date("2026-11-24T09:00:00Z"),
        endsAt: new Date("2026-11-24T10:30:00Z"),
        status: "CANCELLED",
      },
    ],
    [
      outsidePeriodSessionId,
      {
        id: outsidePeriodSessionId,
        classId,
        scheduleId: null,
        startsAt: new Date("2026-10-15T09:00:00Z"),
        endsAt: new Date("2026-10-15T10:30:00Z"),
        status: "SCHEDULED",
      },
    ],
  ]);

  const trials = new Map<string, TrialRecord>();
  const attendances = new Map<string, "PRESENT" | "ABSENT">();
  const finalizedSnapshots = new Set<string>(); // key: `${enrollmentId}:${sessionId}`
  const trialInvoiceStatuses = new Map<string, "FINALIZED" | "VOIDED">();

  const periods = [
    {
      id: randomUUID(),
      enrollmentId,
      startedAt: new Date("2026-11-01T00:00:00Z"),
      endedAt: null as Date | null,
    },
  ];

  function hydrateTrial(trial: TrialRecord) {
    const sess = sessions.get(trial.sessionId)!;
    const attStatus = attendances.get(
      `${trial.enrollmentId}:${trial.sessionId}`,
    );
    const invoiceStatus = trialInvoiceStatuses.get(trial.id);
    return {
      ...trial,
      enrollment: {
        student: {
          id: studentId,
          studentCode: "STU-001",
          fullName: "Nguyen Van A",
        },
      },
      session: {
        id: sess.id,
        startsAt: sess.startsAt,
        endsAt: sess.endsAt,
        status: sess.status,
        attendance: attStatus
          ? [{ status: attStatus, enrollmentId: trial.enrollmentId }]
          : [],
      },
      snapshots: invoiceStatus
        ? [{ invoiceItem: { invoice: { status: invoiceStatus } } }]
        : [],
    };
  }

  const tx = {
    $executeRaw: async (parts: TemplateStringsArray) => {
      assert.match(parts.join("?"), /UPDATE "Enrollment"/);
      return 1;
    },
    $queryRaw: async (parts: TemplateStringsArray, id: string) => {
      const sql = parts.join("?");
      if (sql.includes('FROM "Class"')) {
        assert.match(sql, /FOR SHARE/);
        if (id === classId) return [{ teacherId, archivedAt: null }];
        if (id === otherClassId)
          return [{ teacherId: otherTeacherId, archivedAt: null }];
        return [];
      }
      if (sql.includes('FROM "Enrollment"')) {
        assert.match(sql, /FOR UPDATE/);
        if (id === enrollmentId) {
          return [{ id: enrollmentId, studentId, classId, status: "ACTIVE" }];
        }
        return [];
      }
      if (sql.includes('FROM "ClassSession"')) {
        assert.match(sql, /FOR SHARE/);
        const s = sessions.get(id);
        return s ? [s] : [];
      }
      return [];
    },
    student: {
      findUnique: async ({ where }: { where: { id: string } }) =>
        where.id === studentId
          ? {
              id: studentId,
              studentCode: "STU-001",
              fullName: "Nguyen Van A",
              archivedAt: null,
            }
          : null,
    },
    class: {
      findUnique: async ({ where }: { where: { id: string } }) => {
        if (where.id === classId)
          return { id: classId, teacherId, archivedAt: null };
        if (where.id === otherClassId)
          return {
            id: otherClassId,
            teacherId: otherTeacherId,
            archivedAt: null,
          };
        return null;
      },
    },
    enrollment: {
      findUnique: async ({ where }: { where: { id: string } }) =>
        where.id === enrollmentId
          ? {
              id: enrollmentId,
              classId,
              class: { teacherId, archivedAt: null },
            }
          : null,
      findMany: async ({
        where,
      }: {
        where: { id: { in: string[] }; classId: string };
      }) => {
        return where.id.in
          .filter((id) => id === enrollmentId && where.classId === classId)
          .map((id) => ({ id }));
      },
    },
    enrollmentPeriod: {
      findFirst: async ({
        where,
      }: {
        where: { enrollmentId: string; startedAt: { lte: Date } };
      }) => {
        if (where.enrollmentId !== enrollmentId) return null;
        const targetTime = where.startedAt.lte;
        return (
          periods.find(
            (p) =>
              p.startedAt <= targetTime &&
              (p.endedAt === null || p.endedAt > targetTime),
          ) ?? null
        );
      },
    },
    classSession: {
      findUnique: async ({ where }: { where: { id: string } }) => {
        const s = sessions.get(where.id);
        if (!s) return null;
        const activeTrials = [...trials.values()].filter(
          (tr) => tr.sessionId === s.id && tr.revokedAt === null,
        ).length;
        const allTrials = [...trials.values()].filter(
          (tr) => tr.sessionId === s.id,
        ).length;
        return {
          ...s,
          class: {
            teacherId: s.classId === classId ? teacherId : otherTeacherId,
            archivedAt: null,
          },
          _count: {
            attendance: attendances.has(`${enrollmentId}:${s.id}`) ? 1 : 0,
            freeTrials: allTrials > 0 ? activeTrials || allTrials : 0,
          },
        };
      },
    },
    attendance: {
      findUnique: async ({
        where,
      }: {
        where: {
          enrollmentId_sessionId: { enrollmentId: string; sessionId: string };
        };
      }) => {
        const key = `${where.enrollmentId_sessionId.enrollmentId}:${where.enrollmentId_sessionId.sessionId}`;
        const status = attendances.get(key);
        return status ? { status } : null;
      },
      upsert: async ({
        where,
        create,
      }: {
        where: {
          enrollmentId_sessionId: { enrollmentId: string; sessionId: string };
        };
        create: { status: "PRESENT" | "ABSENT" };
      }) => {
        const key = `${where.enrollmentId_sessionId.enrollmentId}:${where.enrollmentId_sessionId.sessionId}`;
        attendances.set(key, create.status);
        return { status: create.status };
      },
    },
    invoiceSessionSnapshot: {
      findFirst: async ({
        where,
      }: {
        where: { enrollmentId: string; sessionId: string };
      }) => {
        return finalizedSnapshots.has(
          `${where.enrollmentId}:${where.sessionId}`,
        )
          ? { id: randomUUID() }
          : null;
      },
    },
    freeTrial: {
      findMany: async ({
        where,
      }: {
        where: {
          classId?: string;
          enrollmentId?: string;
          revokedAt?: null | { not: null };
        };
      }) => {
        return [...trials.values()]
          .filter((tr) => {
            if (where.classId && tr.classId !== where.classId) return false;
            if (where.enrollmentId && tr.enrollmentId !== where.enrollmentId)
              return false;
            if (where.revokedAt === null && tr.revokedAt !== null) return false;
            if (
              where.revokedAt &&
              typeof where.revokedAt === "object" &&
              tr.revokedAt === null
            ) {
              return false;
            }
            return true;
          })
          .map(hydrateTrial);
      },
      findFirst: async ({
        where,
      }: {
        where: {
          enrollmentId?: string;
          sessionId?: string;
          revokedAt?: null;
          isOverride?: boolean;
        };
      }) => {
        return (
          [...trials.values()].find((tr) => {
            if (where.enrollmentId && tr.enrollmentId !== where.enrollmentId)
              return false;
            if (where.sessionId && tr.sessionId !== where.sessionId)
              return false;
            if (where.revokedAt === null && tr.revokedAt !== null) return false;
            if (
              where.isOverride !== undefined &&
              tr.isOverride !== where.isOverride
            )
              return false;
            return true;
          }) ?? null
        );
      },
      findUnique: async ({ where }: { where: { id: string } }) => {
        const tr = trials.get(where.id);
        return tr ? hydrateTrial(tr) : null;
      },
      create: async ({
        data,
      }: {
        data: {
          enrollmentId: string;
          classId: string;
          sessionId: string;
          reason: string;
          isOverride: boolean;
          createdById: string;
        };
      }) => {
        const record: TrialRecord = {
          id: randomUUID(),
          enrollmentId: data.enrollmentId,
          classId: data.classId,
          sessionId: data.sessionId,
          reason: data.reason,
          isOverride: data.isOverride,
          createdById: data.createdById,
          createdAt: new Date(),
          revokedById: null,
          revokedAt: null,
          revocationReason: null,
        };
        trials.set(record.id, record);
        return hydrateTrial(record);
      },
      update: async ({
        where,
        data,
      }: {
        where: { id: string };
        data: {
          revokedAt: Date;
          revokedById: string;
          revocationReason: string;
        };
      }) => {
        const existing = trials.get(where.id)!;
        const updated: TrialRecord = {
          ...existing,
          revokedAt: data.revokedAt,
          revokedById: data.revokedById,
          revocationReason: data.revocationReason,
        };
        trials.set(where.id, updated);
        return hydrateTrial(updated);
      },
    },
  };

  const prisma = getPrisma() as unknown as {
    $transaction: unknown;
    user: { findUnique: unknown };
    classSession: typeof tx.classSession;
    freeTrial: typeof tx.freeTrial;
  };
  const originalTransaction = prisma.$transaction;
  const originalUserFindUnique = prisma.user.findUnique;
  const originalClassSession = prisma.classSession;
  const originalFreeTrial = prisma.freeTrial;

  prisma.$transaction = async (fn: (client: typeof tx) => Promise<unknown>) =>
    fn(tx);
  prisma.classSession = tx.classSession;
  prisma.freeTrial = tx.freeTrial;
  prisma.user.findUnique = async ({ where }: { where: { id: string } }) => {
    if (where.id === adminUserId) {
      return {
        id: adminUserId,
        fullName: "Admin",
        email: "admin@test.local",
        role: "ADMIN",
        isActive: true,
        registrationStatus: "APPROVED",
        teacherProfile: null,
      };
    }
    if (where.id === teacherUserId) {
      return {
        id: teacherUserId,
        fullName: "Teacher",
        email: "teacher@test.local",
        role: "TEACHER",
        isActive: true,
        registrationStatus: "APPROVED",
        teacherProfile: { id: teacherId },
      };
    }
    if (where.id === otherTeacherUserId) {
      return {
        id: otherTeacherUserId,
        fullName: "Other Teacher",
        email: "other@test.local",
        role: "TEACHER",
        isActive: true,
        registrationStatus: "APPROVED",
        teacherProfile: { id: otherTeacherId },
      };
    }
    return null;
  };

  const server = app.listen(0);
  await once(server, "listening");
  t.after(() => {
    server.close();
    prisma.$transaction = originalTransaction;
    prisma.user.findUnique = originalUserFindUnique;
    prisma.classSession = originalClassSession;
    prisma.freeTrial = originalFreeTrial;
  });

  const { port } = server.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${port}/api`;

  const adminToken = await issueAccessToken(adminUserId, "ADMIN");
  const teacherToken = await issueAccessToken(teacherUserId, "TEACHER");
  const otherTeacherToken = await issueAccessToken(
    otherTeacherUserId,
    "TEACHER",
  );

  async function api(
    method: string,
    path: string,
    token: string | null,
    body?: unknown,
  ) {
    const res = await fetch(`${baseUrl}${path}`, {
      method,
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const json = await res.json().catch(() => null);
    return { status: res.status, json };
  }

  await t.test(
    "enforces authentication and ADMIN-only writes vs TEACHER scoped reads",
    async () => {
      const unauth = await api("GET", `/classes/${classId}/free-trials`, null);
      assert.equal(unauth.status, 401);

      const teacherCreate = await api(
        "POST",
        `/enrollments/${enrollmentId}/free-trials`,
        teacherToken,
        { sessionId: session1Id, reason: "Teacher attempt" },
      );
      assert.equal(teacherCreate.status, 403);

      const otherTeacherReadClass = await api(
        "GET",
        `/classes/${classId}/free-trials`,
        otherTeacherToken,
      );
      assert.equal(otherTeacherReadClass.status, 404);

      const otherTeacherReadEnrollment = await api(
        "GET",
        `/enrollments/${enrollmentId}/free-trials`,
        otherTeacherToken,
      );
      assert.equal(otherTeacherReadEnrollment.status, 404);

      const teacherReadClass = await api(
        "GET",
        `/classes/${classId}/free-trials`,
        teacherToken,
      );
      assert.equal(teacherReadClass.status, 200);
      assert.deepEqual(teacherReadClass.json.data, []);
    },
  );

  await t.test(
    "validates session status, enrollment period, duplicate, and default limit with override",
    async () => {
      const blankReason = await api(
        "POST",
        `/enrollments/${enrollmentId}/free-trials`,
        adminToken,
        { sessionId: session1Id, reason: "   " },
      );
      assert.equal(blankReason.status, 400);

      const cancelled = await api(
        "POST",
        `/enrollments/${enrollmentId}/free-trials`,
        adminToken,
        { sessionId: cancelledSessionId, reason: "Trial" },
      );
      assert.equal(cancelled.status, 409);

      const outsidePeriod = await api(
        "POST",
        `/enrollments/${enrollmentId}/free-trials`,
        adminToken,
        { sessionId: outsidePeriodSessionId, reason: "Trial" },
      );
      assert.equal(outsidePeriod.status, 409);

      const created = await api(
        "POST",
        `/enrollments/${enrollmentId}/free-trials`,
        adminToken,
        { sessionId: session1Id, reason: "First trial session" },
      );
      assert.equal(created.status, 201);
      const firstTrialId = created.json.data.id;
      assert.equal(created.json.data.isOverride, false);
      assert.equal(created.json.data.consumed, false);

      // Duplicate active trial on same session is rejected.
      const dup = await api(
        "POST",
        `/enrollments/${enrollmentId}/free-trials`,
        adminToken,
        { sessionId: session1Id, reason: "Duplicate", isOverride: true },
      );
      assert.equal(dup.status, 409);

      // Second trial without override is rejected by default limit (1 per student per class).
      const limitBlocked = await api(
        "POST",
        `/enrollments/${enrollmentId}/free-trials`,
        adminToken,
        { sessionId: session2Id, reason: "Second trial" },
      );
      assert.equal(limitBlocked.status, 409);

      // Teacher cannot revoke.
      const teacherRevoke = await api(
        "POST",
        `/free-trials/${firstTrialId}/revoke`,
        teacherToken,
        { revocationReason: "Teacher revoke" },
      );
      assert.equal(teacherRevoke.status, 403);

      // Admin revokes before consumption -> frees up default quota!
      const revoked = await api(
        "POST",
        `/free-trials/${firstTrialId}/revoke`,
        adminToken,
        { revocationReason: "Student rescheduled" },
      );
      assert.equal(revoked.status, 200);
      assert.equal(revoked.json.data.revocationReason, "Student rescheduled");

      // Re-revoking fails.
      const doubleRevoke = await api(
        "POST",
        `/free-trials/${firstTrialId}/revoke`,
        adminToken,
        { revocationReason: "Again" },
      );
      assert.equal(doubleRevoke.status, 409);

      // Now session2 can be designated without override because first trial was revoked before consumption.
      const secondCreated = await api(
        "POST",
        `/enrollments/${enrollmentId}/free-trials`,
        adminToken,
        { sessionId: session2Id, reason: "Rescheduled trial" },
      );
      assert.equal(secondCreated.status, 201);

      // Admin can still grant an override trial on session1.
      const overrideCreated = await api(
        "POST",
        `/enrollments/${enrollmentId}/free-trials`,
        adminToken,
        { sessionId: session1Id, reason: "Admin exception", isOverride: true },
      );
      assert.equal(overrideCreated.status, 201);
      assert.equal(overrideCreated.json.data.isOverride, true);
    },
  );

  await t.test(
    "protects finalized invoices, ABSENT attendance, and session cancel/delete",
    async () => {
      const enrollmentSummary = await api(
        "GET",
        `/enrollments/${enrollmentId}/free-trials`,
        teacherToken,
      );
      assert.equal(enrollmentSummary.status, 200);
      assert.equal(enrollmentSummary.json.data.summary.activeCount, 2);
      assert.equal(enrollmentSummary.json.data.summary.limitReached, true);

      // Non-override active free trial on session2 blocks marking ABSENT.
      const absentBlocked = await api(
        "PUT",
        `/sessions/${session2Id}/attendance`,
        teacherToken,
        { records: [{ enrollmentId, status: "ABSENT" }] },
      );
      assert.equal(absentBlocked.status, 409);
      assert.equal(absentBlocked.json.error.code, "FREE_TRIAL_CONFLICT");

      // Marking PRESENT is allowed.
      const presentOk = await api(
        "PUT",
        `/sessions/${session2Id}/attendance`,
        teacherToken,
        { records: [{ enrollmentId, status: "PRESENT" }] },
      );
      assert.equal(presentOk.status, 200);

      // Cancelling or deleting a session with an active free trial is blocked.
      const cancelBlocked = await api(
        "PATCH",
        `/sessions/${session1Id}/cancel`,
        adminToken,
      );
      assert.equal(cancelBlocked.status, 409);
      assert.equal(cancelBlocked.json.error.code, "SESSION_HAS_FREE_TRIAL");

      const deleteBlocked = await api(
        "DELETE",
        `/sessions/${session1Id}`,
        adminToken,
      );
      assert.equal(deleteBlocked.status, 409);
      assert.equal(deleteBlocked.json.error.code, "SESSION_HAS_FREE_TRIAL");

      // Finalized invoice locks revocation.
      const activeTrialOnSession2 = [...trials.values()].find(
        (tr) => tr.sessionId === session2Id && tr.revokedAt === null,
      )!;
      trialInvoiceStatuses.set(activeTrialOnSession2.id, "FINALIZED");
      finalizedSnapshots.add(`${enrollmentId}:${session2Id}`);

      const revokeFinalized = await api(
        "POST",
        `/free-trials/${activeTrialOnSession2.id}/revoke`,
        adminToken,
        { revocationReason: "Too late" },
      );
      assert.equal(revokeFinalized.status, 409);

      trialInvoiceStatuses.set(activeTrialOnSession2.id, "VOIDED");
      finalizedSnapshots.delete(`${enrollmentId}:${session2Id}`);
      const revokeAfterVoid = await api(
        "POST",
        `/free-trials/${activeTrialOnSession2.id}/revoke`,
        adminToken,
        { revocationReason: "Correct replacement calculation" },
      );
      assert.equal(revokeAfterVoid.status, 200);
      assert.equal(revokeAfterVoid.json.data.consumed, true);
      assert.equal(revokeAfterVoid.json.data.lockedByInvoice, false);
    },
  );
});
