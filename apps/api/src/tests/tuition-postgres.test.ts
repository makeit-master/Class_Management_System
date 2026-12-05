import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { Pool, type PoolClient } from "pg";

const optedIn = process.env.RUN_TUITION_DB_TESTS === "1";

function localDatabaseUrl(): string {
  const raw = process.env.TUITION_TEST_DATABASE_URL ?? "";
  const url = URL.canParse(raw) ? new URL(raw) : null;
  if (
    !url ||
    !["postgres:", "postgresql:"].includes(url.protocol) ||
    !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) ||
    !/^\/[a-zA-Z0-9_]+_test$/.test(url.pathname) ||
    url.search ||
    url.hash
  ) {
    throw new Error(
      "TUITION_TEST_DATABASE_URL must point to a local PostgreSQL *_test database without URL options.",
    );
  }
  return url.href;
}

const created = "2026-11-30T01:00:00";
const finalized = "2026-11-30T02:00:00";
const voided = "2026-11-30T03:00:00";
const month = "2026-11";

async function draft(
  db: Pool | PoolClient,
  student: string,
  actor: string,
  options: {
    id?: string;
    number?: string;
    month?: string;
    replaces?: string;
    createdAt?: string;
    subtotal?: bigint;
    discount?: bigint;
  } = {},
) {
  const id = options.id ?? randomUUID();
  const subtotal = options.subtotal ?? 0n;
  const discount = options.discount ?? 0n;
  await db.query(
    `INSERT INTO "TuitionInvoice" ("id","invoiceNumber","studentId","billingMonth",
       "studentNameSnapshot","studentCodeSnapshot","createdById","createdAt","updatedAt",
       "replacesInvoiceId","subtotalVnd","discountAmountVnd","totalVnd")
     VALUES ($1,$2,$3,$4,'Example',$3,$5,$6,$6,$7,$8,$9,$10)`,
    [
      id,
      options.number ?? id,
      student,
      options.month ?? month,
      actor,
      options.createdAt ?? created,
      options.replaces ?? null,
      subtotal,
      discount,
      subtotal - discount,
    ],
  );
  return id;
}

test(
  "M24.2 PostgreSQL tuition invoice foundation",
  {
    skip:
      !optedIn &&
      "Requires explicit opt-in and a migrated local PostgreSQL *_test database",
  },
  async (t) => {
    const pool = new Pool({
      connectionString: localDatabaseUrl(),
      connectionTimeoutMillis: 5000,
    });
    t.after(() => pool.end());
    const db = await pool.connect();
    const actor = randomUUID();
    const [
      student,
      otherStudent,
      classId,
      otherClass,
      enrollment,
      otherEnrollment,
      sameClassOtherStudent,
      session,
      otherSession,
      secondSession,
    ] = Array.from({ length: 10 }, () => randomUUID());

    await db.query("BEGIN");
    try {
      await db.query(
        'INSERT INTO "User" ("id","fullName","email","role","updatedAt") VALUES ($1,\'Admin\',$2,\'ADMIN\',$3)',
        [actor, `${actor}@test.invalid`, created],
      );
      const teacher = randomUUID();
      await db.query(
        'INSERT INTO "Teacher" ("id","userId","updatedAt") VALUES ($1,$2,$3)',
        [teacher, actor, created],
      );
      await db.query(
        'INSERT INTO "Student" ("id","studentCode","fullName","archivedAt","updatedAt") VALUES ($1,$1,\'Archived\',$3,$3),($2,$2,\'Other\',NULL,$3)',
        [student, otherStudent, created],
      );
      await db.query(
        'INSERT INTO "Class" ("id","name","teacherId","updatedAt") VALUES ($1,\'First\',$3,$4),($2,\'Second\',$3,$4)',
        [classId, otherClass, teacher, created],
      );
      await db.query(
        `INSERT INTO "Enrollment" ("id","studentId","classId","status") VALUES
       ($1,$4,$6,'DROPPED'),($2,$4,$7,'ACTIVE'),($3,$5,$6,'ACTIVE')`,
        [
          enrollment,
          otherEnrollment,
          sameClassOtherStudent,
          student,
          otherStudent,
          classId,
          otherClass,
        ],
      );
      await db.query(
        `INSERT INTO "ClassSession" ("id","classId","startsAt","endsAt","status") VALUES
       ($1,$4,'2026-11-20 10:00','2026-11-20 11:00','COMPLETED'),
       ($2,$5,'2026-11-20 10:00','2026-11-20 11:00','COMPLETED'),
       ($3,$4,'2026-11-21 10:00','2026-11-21 11:00','COMPLETED')`,
        [session, otherSession, secondSession, classId, otherClass],
      );

      async function rejects(
        action: () => Promise<unknown>,
        code: string | RegExp,
        constraint?: string | RegExp,
      ) {
        await db.query("SAVEPOINT expected_failure");
        try {
          await assert.rejects(
            action,
            constraint ? { code, constraint } : { code },
          );
        } finally {
          await db.query("ROLLBACK TO SAVEPOINT expected_failure");
          await db.query("RELEASE SAVEPOINT expected_failure");
        }
      }
      async function finalize(id: string, at = finalized) {
        await db.query(
          `UPDATE "TuitionInvoice" SET "status"='FINALIZED',"finalizedById"=$2,"finalizedAt"=$3,
           "updatedAt"=$3,"draftSourceHash"=repeat('a',64),"draftCalculatedAt"=$3,"selectedDiscountId"=NULL
         WHERE id=$1`,
          [id, actor, at],
        );
      }
      async function voidInvoice(id: string) {
        await db.query(
          `UPDATE "TuitionInvoice" SET "status"='VOIDED',"voidedById"=$2,"voidedAt"=$3,
           "updatedAt"=$3,"voidReason"='Correction' WHERE id=$1`,
          [id, actor, voided],
        );
      }
      async function addItem(
        invoiceId: string,
        enrollmentId = enrollment,
        studentId = student,
        itemClass = classId,
      ) {
        const id = randomUUID();
        await db.query(
          `INSERT INTO "InvoiceItem" ("id","invoiceId","enrollmentId","studentId","classId","classNameSnapshot",
           "attendedSessions","billableSessions","freeTrialSessions","amountVnd")
         VALUES ($1,$2,$3,$4,$5,'Class at billing',1,0,1,0)`,
          [id, invoiceId, enrollmentId, studentId, itemClass],
        );
        return id;
      }
      async function addTrial(
        trialEnrollment = enrollment,
        trialSession = session,
      ) {
        const id = randomUUID();
        await db.query(
          `INSERT INTO "FreeTrial" ("id","enrollmentId","classId","sessionId","reason","createdById","createdAt")
         VALUES ($1,$2,$3,$4,'Trial',$5,$6)`,
          [id, trialEnrollment, classId, trialSession, actor, created],
        );
        return id;
      }

      const invoice = await draft(db, student, actor);

      await t.test(
        "partial uniqueness, valid month, and BigInt monetary checks",
        async () => {
          await rejects(
            () => draft(db, student, actor),
            "23505",
            "TuitionInvoice_active_student_month_key",
          );
          await rejects(
            () => draft(db, otherStudent, actor, { number: invoice }),
            "23505",
            "TuitionInvoice_invoiceNumber_key",
          );
          await rejects(
            () => draft(db, student, actor, { month: "2026-13" }),
            "23514",
            "TuitionInvoice_month_check",
          );
          await rejects(
            () =>
              draft(db, student, actor, {
                month: "2026-10",
                subtotal: 1n,
                discount: 2n,
              }),
            "23514",
            "TuitionInvoice_amounts_check",
          );
          await rejects(
            () =>
              draft(db, student, actor, { month: "2026-10", subtotal: -1n }),
            "23514",
            "TuitionInvoice_amounts_check",
          );
          await rejects(
            () =>
              db.query('UPDATE "TuitionInvoice" SET "totalVnd"=1 WHERE id=$1', [
                invoice,
              ]),
            "23514",
            "TuitionInvoice_amounts_check",
          );
          const big = await draft(db, student, actor, {
            month: "2026-10",
            subtotal: 9223372036854775807n,
            discount: 1n,
          });
          const { rows } = await db.query(
            'SELECT "totalVnd" FROM "TuitionInvoice" WHERE id=$1',
            [big],
          );
          assert.equal(rows[0].totalVnd, "9223372036854775806");
        },
      );

      const item = await addItem(invoice);
      const trial = await addTrial();
      const anotherTrial = await addTrial(sameClassOtherStudent);
      const snapshot = randomUUID();
      function addSnapshot(id: string, sessionId: string, freeTrialId: string) {
        return db.query(
          `INSERT INTO "InvoiceSessionSnapshot" ("id","invoiceItemId","enrollmentId","classId","sessionId",
           "sessionStartsAtSnapshot","billingType","freeTrialId","amountVnd")
         VALUES ($1,$2,$3,$4,$5,'2026-11-20 10:00','FREE_TRIAL',$6,0)`,
          [id, item, enrollment, classId, sessionId, freeTrialId],
        );
      }

      await t.test(
        "composite references enforce student, class, enrollment, session and trial identity",
        async () => {
          await rejects(
            () => addItem(invoice),
            "23505",
            "InvoiceItem_invoiceId_classId_key",
          );
          await rejects(
            () => addItem(invoice, enrollment, student, otherClass),
            "23503",
            "InvoiceItem_enrollmentId_studentId_classId_fkey",
          );
          const otherInvoice = await draft(db, otherStudent, actor, {
            month: "2026-08",
          });
          await rejects(
            () => addItem(otherInvoice),
            "23503",
            "InvoiceItem_invoiceId_studentId_fkey",
          );
          await rejects(
            () => addTrial(otherEnrollment),
            "23503",
            "FreeTrial_enrollmentId_classId_fkey",
          );
          await rejects(
            () => addTrial(enrollment, otherSession),
            "23503",
            "FreeTrial_sessionId_classId_fkey",
          );
          await rejects(
            () => addSnapshot(snapshot, otherSession, trial),
            "23503",
            "InvoiceSessionSnapshot_sessionId_classId_fkey",
          );
          await rejects(
            () => addSnapshot(snapshot, secondSession, trial),
            "23503",
            "InvoiceSessionSnapshot_freeTrialId_enrollmentId_sessionId_fkey",
          );
          await rejects(
            () => addSnapshot(snapshot, session, anotherTrial),
            "23503",
            "InvoiceSessionSnapshot_freeTrialId_enrollmentId_sessionId_fkey",
          );
          await addSnapshot(snapshot, session, trial);
          await rejects(
            () => addSnapshot(randomUUID(), session, trial),
            "23505",
            "InvoiceSessionSnapshot_invoiceItemId_sessionId_key",
          );
          // PostgreSQL distinguishes RESTRICT from general FK violations in newer versions.
          await rejects(
            () => db.query('DELETE FROM "ClassSession" WHERE id=$1', [session]),
            /^(23503|23001)$/,
            /^(InvoiceSessionSnapshot|FreeTrial)_sessionId_classId_fkey$/,
          );
        },
      );

      await t.test(
        "missing rates block closing, zero totals finalize, and historical invoices are immutable",
        async () => {
          await rejects(
            () =>
              db.query(
                'UPDATE "InvoiceItem" SET "attendedSessions"=2 WHERE id=$1',
                [item],
              ),
            "23514",
            "InvoiceItem_counts_check",
          );
          await db.query(
            'UPDATE "InvoiceItem" SET "billableSessions"=1,"freeTrialSessions"=0 WHERE id=$1',
            [item],
          );
          await rejects(() => finalize(invoice), "23514");
          await db.query(
            'UPDATE "InvoiceItem" SET "billableSessions"=0,"freeTrialSessions"=1 WHERE id=$1',
            [item],
          );
          const { rows } = await db.query(
            'SELECT "draftRevision" FROM "TuitionInvoice" WHERE id=$1',
            [invoice],
          );
          assert.equal(rows[0].draftRevision, 4);
          await rejects(
            () =>
              db.query(
                'UPDATE "TuitionInvoice" SET status=\'FINALIZED\',"finalizedAt"=$2 WHERE id=$1',
                [invoice, finalized],
              ),
            "23514",
          );
          await finalize(invoice);
          await rejects(
            () => draft(db, student, actor),
            "23505",
            "TuitionInvoice_active_student_month_key",
          );
          await rejects(
            () => draft(db, student, actor, { replaces: invoice }),
            "23514",
          );
          await rejects(
            () =>
              db.query(
                'UPDATE "TuitionInvoice" SET "studentNameSnapshot"=\'Changed\' WHERE id=$1',
                [invoice],
              ),
            "23514",
          );
          await rejects(
            () =>
              db.query(
                'UPDATE "InvoiceItem" SET "classNameSnapshot"=\'Changed\' WHERE id=$1',
                [item],
              ),
            "23514",
          );
          await rejects(
            () =>
              db.query('DELETE FROM "InvoiceSessionSnapshot" WHERE id=$1', [
                snapshot,
              ]),
            "23514",
          );
          await voidInvoice(invoice);
          await rejects(
            () =>
              db.query('DELETE FROM "TuitionInvoice" WHERE id=$1', [invoice]),
            "23514",
          );
          await rejects(
            () =>
              draft(db, student, actor, {
                replaces: invoice,
                month: "2026-12",
                createdAt: voided,
              }),
            "23503",
          );
          await rejects(
            () =>
              draft(db, otherStudent, actor, {
                replaces: invoice,
                createdAt: voided,
              }),
            "23503",
          );
          const self = randomUUID();
          await rejects(
            () => draft(db, student, actor, { id: self, replaces: self }),
            "23514",
            "TuitionInvoice_no_self_replacement_check",
          );
          const replacement = await draft(db, student, actor, {
            replaces: invoice,
            createdAt: voided,
          });
          await finalize(replacement, voided);
          await voidInvoice(replacement);
          await rejects(
            () =>
              draft(db, student, actor, {
                replaces: invoice,
                createdAt: voided,
              }),
            "23505",
          );
          await draft(db, student, actor, {
            replaces: replacement,
            createdAt: voided,
          });
          const history = await db.query(
            'SELECT count(*)::int AS count FROM "TuitionInvoice" WHERE "studentId"=$1 AND "billingMonth"=$2 AND status=\'VOIDED\'',
            [student, month],
          );
          assert.equal(history.rows[0].count, 2);
        },
      );

      await t.test(
        "free trial revocation retains historical snapshots and permits a new designation",
        async () => {
          await rejects(
            () => addTrial(),
            "23505",
            "FreeTrial_active_enrollment_session_key",
          );
          await rejects(
            () =>
              db.query('UPDATE "FreeTrial" SET "revokedAt"=$2 WHERE id=$1', [
                trial,
                voided,
              ]),
            "23514",
            "FreeTrial_audit_check",
          );
          await db.query(
            'UPDATE "FreeTrial" SET "revokedAt"=$2,"revokedById"=$3,"revocationReason"=\'Correction\' WHERE id=$1',
            [trial, voided, actor],
          );
          const newTrial = await addTrial();
          assert.notEqual(newTrial, trial);
          const { rows } = await db.query(
            'SELECT "freeTrialId" FROM "InvoiceSessionSnapshot" WHERE id=$1',
            [snapshot],
          );
          assert.equal(rows[0].freeTrialId, trial);
          await rejects(
            () => db.query('DELETE FROM "FreeTrial" WHERE id=$1', [trial]),
            "23514",
          );
          await rejects(
            () =>
              db.query(
                'UPDATE "FreeTrial" SET "revocationReason"=\'Changed\' WHERE id=$1',
                [trial],
              ),
            "23514",
          );
        },
      );

      await t.test(
        "discount ranges, usage metadata, redemption and reversal history",
        async () => {
          const discountCode = randomUUID();
          const code = discountCode.toUpperCase();
          const addCode = (
            id: string,
            normalized: string,
            type: string,
            value: string,
            limit: number,
            start = created,
            end = voided,
          ) =>
            db.query(
              `INSERT INTO "DiscountCode" ("id","code","name","type","value","globalUsageLimit","validFrom",
           "validUntil","createdById","updatedById","createdAt","updatedAt")
         VALUES ($1,$2,'Promo',$3,$4,$5,$6,$7,$8,$8,$6,$6)`,
              [id, normalized, type, value, limit, start, end, actor],
            );
          await addCode(discountCode, code, "PERCENTAGE", "12.3456", 5);
          await rejects(
            () => addCode(randomUUID(), code, "PERCENTAGE", "10", 5),
            "23505",
            "DiscountCode_code_key",
          );
          await rejects(
            () => addCode(randomUUID(), "lowercase", "PERCENTAGE", "10", 5),
            "23514",
            "DiscountCode_normalized_code_check",
          );
          await rejects(
            () =>
              addCode(randomUUID(), "TOO-HIGH", "PERCENTAGE", "100.0001", 1),
            "23514",
            "DiscountCode_value_check",
          );
          await rejects(
            () => addCode(randomUUID(), "FRACTION", "FIXED_AMOUNT", "4.3", 1),
            "23514",
            "DiscountCode_value_check",
          );
          await rejects(
            () => addCode(randomUUID(), "NAN", "PERCENTAGE", "NaN", 1),
            "23514",
            "DiscountCode_value_check",
          );
          await rejects(
            () => addCode(randomUUID(), "LIMIT", "FIXED_AMOUNT", "10", 0),
            "23514",
            "DiscountCode_validity_check",
          );
          await rejects(
            () =>
              addCode(
                randomUUID(),
                "DATE",
                "FIXED_AMOUNT",
                "10",
                1,
                voided,
                voided,
              ),
            "23514",
            "DiscountCode_validity_check",
          );

          const target = await draft(db, student, actor, {
            month: "2026-09",
            subtotal: 100n,
            discount: 12n,
          });
          const redemption = randomUUID();
          const apply = (
            id: string,
            redemptionStudent = student,
            amount = 12,
          ) =>
            db.query(
              `INSERT INTO "DiscountRedemption" ("id","discountCodeId","invoiceId","studentId","codeSnapshot",
           "typeSnapshot","valueSnapshot","discountAmountVnd","appliedAt")
         VALUES ($1,$2,$3,$4,$5,'PERCENTAGE',12.3456,$6,$7)`,
              [
                id,
                discountCode,
                target,
                redemptionStudent,
                code,
                amount,
                finalized,
              ],
            );
          await rejects(() => apply(redemption), "23514");
          await finalize(target);
          await rejects(() => apply(redemption, otherStudent), "23503");
          await rejects(() => apply(redemption, student, 10), "23514");
          await apply(redemption);
          await rejects(() => apply(randomUUID()), "23505");
          const reverse = () =>
            db.query(
              'UPDATE "DiscountRedemption" SET status=\'REVERSED\',"reversedAt"=$2 WHERE id=$1',
              [redemption, voided],
            );
          await rejects(reverse, "23514");
          await voidInvoice(target);
          await reverse();
          await rejects(reverse, "23514");
          await rejects(
            () =>
              db.query('DELETE FROM "DiscountRedemption" WHERE id=$1', [
                redemption,
              ]),
            "23514",
          );
          const { rows } = await db.query(
            'SELECT status,"codeSnapshot","valueSnapshot" FROM "DiscountRedemption" WHERE id=$1',
            [redemption],
          );
          assert.deepEqual(rows, [
            {
              status: "REVERSED",
              codeSnapshot: code,
              valueSnapshot: "12.3456",
            },
          ]);
        },
      );

      await t.test(
        "all six tables enable RLS without public policies",
        async () => {
          const tables = [
            "TuitionInvoice",
            "InvoiceItem",
            "InvoiceSessionSnapshot",
            "FreeTrial",
            "DiscountCode",
            "DiscountRedemption",
          ];
          const { rows } = await db.query(
            `SELECT c.relrowsecurity, count(p.polname)::int AS policies
         FROM pg_class c LEFT JOIN pg_policy p ON p.polrelid=c.oid
         WHERE c.relnamespace=current_schema()::regnamespace AND c.relname=ANY($1)
         GROUP BY c.oid`,
            [tables],
          );
          assert.deepEqual(
            rows,
            tables.map(() => ({ relrowsecurity: true, policies: 0 })),
          );
        },
      );
      await t.test(
        "M24.10 non-owner access is denied by ACL and RLS",
        async () => {
          const role = `classflow_rls_${randomUUID().replaceAll("-", "")}`;
          const tables = [
            "TuitionInvoice",
            "InvoiceItem",
            "InvoiceSessionSnapshot",
            "FreeTrial",
            "DiscountCode",
            "DiscountRedemption",
          ];
          const qualified = tables
            .map((table) => `public."${table}"`)
            .join(", ");
          // The role, grants, and test policy are rolled back with the enclosing transaction.
          await db.query(`CREATE ROLE ${role} NOLOGIN NOSUPERUSER NOBYPASSRLS`);
          await db.query(`GRANT USAGE ON SCHEMA public TO ${role}`);
          try {
            await db.query(`SET LOCAL ROLE ${role}`);
            for (const table of tables)
              await rejects(
                () => db.query(`SELECT 1 FROM public."${table}" LIMIT 1`),
                "42501",
              );

            await db.query("RESET ROLE");
            await db.query(`GRANT SELECT, INSERT ON ${qualified} TO ${role}`);
            await db.query(`SET LOCAL ROLE ${role}`);
            for (const table of tables) {
              const visible = await db.query(
                `SELECT count(*)::int AS count FROM public."${table}"`,
              );
              assert.equal(visible.rows[0].count, 0, table);
            }
            await rejects(
              () => draft(db, otherStudent, actor, { month: "2026-08" }),
              "42501",
            );
            const permissions = await db.query(
              `SELECT current_user AS role, row_security_active('public."TuitionInvoice"') AS rls,
             has_table_privilege('public."TuitionInvoice"', 'DELETE') AS can_delete,
             has_table_privilege('public."TuitionInvoice"', 'TRUNCATE') AS can_truncate`,
            );
            assert.deepEqual(permissions.rows, [
              { role, rls: true, can_delete: false, can_truncate: false },
            ]);

            await db.query("RESET ROLE");
            await db.query(
              `CREATE POLICY classflow_test_invoice_read ON public."TuitionInvoice" FOR SELECT TO ${role} USING (true)`,
            );
            await db.query(`SET LOCAL ROLE ${role}`);
            const allowed = await db.query(
              'SELECT id FROM public."TuitionInvoice" WHERE id=$1',
              [invoice],
            );
            assert.equal(allowed.rows[0]?.id, invoice);
            await rejects(
              () => draft(db, otherStudent, actor, { month: "2026-08" }),
              "42501",
            );
          } finally {
            await db.query("RESET ROLE");
          }
        },
      );
    } finally {
      await db.query("ROLLBACK");
      db.release();
    }

    await t.test(
      "concurrent duplicate draft creation persists only one invoice",
      async () => {
        // Committed fixtures use random IDs and stay in the disposable database.
        await pool.query(
          'INSERT INTO "User" ("id","fullName","email","role","updatedAt") VALUES ($1,\'Admin\',$2,\'ADMIN\',$3)',
          [actor, `${actor}@test.invalid`, created],
        );
        await pool.query(
          'INSERT INTO "Student" ("id","studentCode","fullName","updatedAt") VALUES ($1,$1,\'Concurrent\',$2)',
          [student, created],
        );
        const winner = await pool.connect();
        try {
          await winner.query("BEGIN");
          await draft(winner, student, actor);
          const competitor = assert.rejects(() => draft(pool, student, actor), {
            code: "23505",
            constraint: "TuitionInvoice_active_student_month_key",
          });
          try {
            await winner.query("COMMIT");
          } finally {
            await competitor;
          }
        } finally {
          await winner.query("ROLLBACK");
          winner.release();
        }
        const { rows } = await pool.query(
          'SELECT count(*)::int AS count FROM "TuitionInvoice" WHERE "studentId"=$1',
          [student],
        );
        assert.equal(rows[0].count, 1);
      },
    );
  },
);

test(
  "M24.4 PostgreSQL discount-code management",
  { skip: !optedIn },
  async (t) => {
    const url = localDatabaseUrl();
    process.env.DATABASE_URL = url;
    process.env.AUTH_JWT_SECRET = "isolated-discount-postgres-tests-only";
    const { app } = await import("../app.js");
    const { issueAccessToken } = await import("../auth/token.js");
    const { getPrisma, disconnectPrisma } = await import("../lib/prisma.js");
    const { getEligibleDiscountSnapshot } =
      await import("../services/discount-code.js");
    const pool = new Pool({ connectionString: url });
    const server = app.listen(0, "127.0.0.1");
    t.after(async () => {
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      );
      await Promise.all([pool.end(), disconnectPrisma()]);
    });
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.once("listening", resolve);
    });
    const address = server.address();
    assert(address && typeof address === "object");
    const base = `http://127.0.0.1:${address.port}/api/discount-codes`;

    const admin = randomUUID();
    const editor = randomUUID();
    const teacher = randomUUID();
    const students = [randomUUID(), randomUUID()];
    for (const id of [admin, editor, teacher]) {
      await pool.query(
        `INSERT INTO "User" ("id","fullName","email","role","registrationStatus","updatedAt")
       VALUES ($1,'Fixture',$2,$3,'APPROVED',now())`,
        [id, `${id}@test.invalid`, id === teacher ? "TEACHER" : "ADMIN"],
      );
    }
    for (const id of students) {
      await pool.query(
        `INSERT INTO "Student" ("id","studentCode","fullName","updatedAt")
       VALUES ($1,$1,'Fixture',now())`,
        [id],
      );
    }
    const adminToken = await issueAccessToken(admin, "ADMIN");
    const editorToken = await issueAccessToken(editor, "ADMIN");
    const teacherToken = await issueAccessToken(teacher, "TEACHER");

    async function request(
      method: string,
      path = "",
      token: string | null = adminToken,
      body?: object,
    ) {
      const response = await fetch(base + path, {
        method,
        headers: {
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...(body ? { "Content-Type": "application/json" } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
      });
      return { status: response.status, body: await response.json() };
    }

    const rawCode = randomUUID().toLowerCase();
    const input = {
      code: `  ${rawCode}  `,
      name: "Tuition discount",
      type: "PERCENTAGE",
      value: "12.3456",
      validFrom: "2026-11-29T01:00:00+01:00",
      validUntil: "2026-12-01T00:00:00Z",
      globalUsageLimit: 1,
      perStudentUsageLimit: 1,
    };
    let id: string;
    await t.test(
      "auth, precision, audit, normalized uniqueness and CRUD",
      async () => {
        assert.equal((await request("GET", "", null)).status, 401);
        assert.equal((await request("GET", "", teacherToken)).status, 403);
        assert.equal(
          (await request("POST", "", teacherToken, input)).status,
          403,
        );
        for (const invalid of [
          { code: "straße" },
          { value: "12.34567" },
          { value: "100.0001" },
          { value: 12.34 },
          { globalUsageLimit: 0 },
          { globalUsageLimit: 2_147_483_648 },
          { validUntil: input.validFrom },
          { validUntil: "2026-12-01T00:00:00.0001Z" },
          { type: "FIXED_AMOUNT", value: "9223372036854775808" },
          { type: "FIXED_AMOUNT", value: "1.0001" },
          { createdById: teacher },
        ]) {
          const result = await request("POST", "", adminToken, {
            ...input,
            ...invalid,
          });
          assert.equal(result.status, 400, JSON.stringify(result));
        }
        const responses = await Promise.all([
          request("POST", "", adminToken, input),
          request("POST", "", adminToken, {
            ...input,
            code: rawCode.toUpperCase(),
          }),
        ]);
        assert.deepEqual(
          responses.map((result) => result.status).sort(),
          [201, 409],
        );
        const data = responses.find((response) => response.status === 201)!.body
          .data;
        id = data.id;
        assert.equal(data.code, rawCode.toUpperCase());
        assert.equal(data.value, "12.3456");
        assert.equal(data.validFrom, "2026-11-29T00:00:00.000Z");
        assert.equal(data.createdById, admin);
        assert.equal(data.updatedById, admin);
        assert.equal((await request("GET", `/${id}`)).body.data.id, id);
        assert(
          (await request("GET")).body.data.some(
            (item: { id: string }) => item.id === id,
          ),
        );
        assert.equal((await request("GET", `/${randomUUID()}`)).status, 404);
        assert.equal(
          (await request("PATCH", `/${id}`, teacherToken, { isActive: false }))
            .status,
          403,
        );
        assert.equal(
          (await request("PATCH", `/${id}`, adminToken, {})).status,
          400,
        );
        assert.equal(
          (
            await request("PATCH", `/${id}`, adminToken, {
              type: "FIXED_AMOUNT",
            })
          ).status,
          400,
        );
        const edited = await request("PATCH", `/${id}`, editorToken, {
          description: "Updated",
        });
        assert.equal(edited.status, 200);
        assert.equal(edited.body.data.createdById, admin);
        assert.equal(edited.body.data.updatedById, editor);
      },
    );

    const prisma = getPrisma();
    const check = (student: string, at: string) =>
      prisma.$transaction((tx) =>
        getEligibleDiscountSnapshot(tx, id, student, new Date(at)),
      );
    const start = "2026-11-29T00:00:00Z";
    await t.test(
      "inclusive start, exclusive end, null bounds and deactivation",
      async () => {
        const snapshot = await check(students[0], start);
        assert.equal(snapshot.valueSnapshot.toString(), input.value);
        assert.equal(snapshot.codeSnapshot, rawCode.toUpperCase());
        assert.equal(snapshot.typeSnapshot, input.type);
        await assert.rejects(check(students[0], "2026-11-28T23:59:59.999Z"), {
          status: 409,
        });
        await assert.rejects(check(students[0], input.validUntil), {
          status: 409,
        });
        assert.equal(
          (await request("PATCH", `/${id}`, adminToken, { isActive: false }))
            .status,
          200,
        );
        await assert.rejects(check(students[0], start), { status: 409 });
        const updated = await request("PATCH", `/${id}`, adminToken, {
          isActive: true,
          validFrom: null,
        });
        assert.equal(updated.status, 200);
        assert.equal(updated.body.data.validFrom, null);
        await check(students[0], "2026-11-28T23:59:59.999Z");
      },
    );

    await t.test(
      "concurrent final-slot check, per-student quota and reversed history",
      async () => {
        async function finalizedFixture(student: string, billingMonth = month) {
          const invoice = await draft(pool, student, admin, {
            month: billingMonth,
          });
          await pool.query(
            `UPDATE "TuitionInvoice" SET "status"='FINALIZED',"finalizedById"=$2,"finalizedAt"=$3,
         "updatedAt"=$3,"draftSourceHash"=repeat('a',64),"draftCalculatedAt"=$3 WHERE id=$1`,
            [invoice, admin, finalized],
          );
          return invoice;
        }

        // Insert redemption fixtures under the same lock to exercise the quota race.
        function redeemFixture(studentId: string, invoiceId: string) {
          return prisma.$transaction(async (tx) => {
            const snapshot = await getEligibleDiscountSnapshot(
              tx,
              id,
              studentId,
              new Date(finalized + "Z"),
            );
            return tx.discountRedemption.create({
              data: {
                ...snapshot,
                studentId,
                invoiceId,
                appliedAt: new Date(finalized + "Z"),
                discountAmountVnd: 0n,
              },
            });
          });
        }

        const invoices = await Promise.all(
          students.map((student) => finalizedFixture(student)),
        );
        const competing = await Promise.allSettled(
          students.map((studentId, index) =>
            redeemFixture(studentId, invoices[index]),
          ),
        );
        const winners = competing.filter(
          (result) => result.status === "fulfilled",
        );
        const losers = competing.filter(
          (result) => result.status === "rejected",
        );
        assert.equal(winners.length, 1);
        assert.equal(losers.length, 1);
        assert.match(losers[0].reason.message, /global usage limit/);
        const redemption = winners[0].value;
        assert.equal(
          (
            await request("PATCH", `/${id}`, adminToken, {
              globalUsageLimit: null,
            })
          ).status,
          200,
        );
        await assert.rejects(
          check(redemption.studentId, start),
          /per-student usage limit/,
        );
        await check(
          students.find((student) => student !== redemption.studentId)!,
          start,
        );

        await pool.query(
          `UPDATE "TuitionInvoice" SET "status"='VOIDED',"voidedById"=$2,"voidedAt"=$3,
       "updatedAt"=$3,"voidReason"='Fixture correction' WHERE id=$1`,
          [redemption.invoiceId, admin, voided],
        );
        await pool.query(
          `UPDATE "DiscountRedemption" SET status='REVERSED',"reversedAt"=$2 WHERE id=$1`,
          [redemption.id, voided],
        );
        await check(redemption.studentId, voided + "Z");
        const history = await prisma.discountRedemption.findUniqueOrThrow({
          where: { id: redemption.id },
        });
        assert.equal(history.status, "REVERSED");
        assert.equal(history.valueSnapshot.toString(), input.value);

        const edit = await request("PATCH", `/${id}`, adminToken, {
          code: `edited-${rawCode}`,
          value: "20",
          perStudentUsageLimit: null,
        });
        assert.equal(edit.status, 200);
        const retained = await prisma.discountRedemption.findUniqueOrThrow({
          where: { id: redemption.id },
        });
        assert.equal(retained.codeSnapshot, rawCode.toUpperCase());
        assert.equal(retained.valueSnapshot.toString(), input.value);

        for (const billingMonth of ["2026-08", "2026-09"]) {
          const invoiceId = await finalizedFixture(
            redemption.studentId,
            billingMonth,
          );
          await redeemFixture(redemption.studentId, invoiceId);
        }
        const raised = await request("PATCH", `/${id}`, adminToken, {
          globalUsageLimit: 3,
          perStudentUsageLimit: 3,
        });
        assert.equal(raised.status, 200);
        const tooLowGlobal = await request("PATCH", `/${id}`, adminToken, {
          globalUsageLimit: 1,
        });
        assert.equal(tooLowGlobal.status, 409);
        const tooLowPerStudent = await request("PATCH", `/${id}`, adminToken, {
          perStudentUsageLimit: 1,
        });
        assert.equal(tooLowPerStudent.status, 409);
        const current = await request("GET", `/${id}`);
        assert.equal(current.status, 200);
        assert.equal(current.body.data.globalUsageLimit, 3);
        assert.equal(current.body.data.perStudentUsageLimit, 3);
        const full = await request("PATCH", `/${id}`, adminToken, {
          globalUsageLimit: 2,
          perStudentUsageLimit: 2,
        });
        assert.equal(full.status, 200);
      },
    );
  },
);

test(
  "M24.5 PostgreSQL draft invoice calculation",
  { skip: !optedIn },
  async (t) => {
    const url = localDatabaseUrl();
    process.env.DATABASE_URL = url;
    process.env.AUTH_JWT_SECRET = "isolated-draft-postgres-tests-only";
    const { app } = await import("../app.js");
    const { issueAccessToken } = await import("../auth/token.js");
    const { getPrisma, disconnectPrisma } = await import("../lib/prisma.js");
    const prisma = getPrisma();
    const server = app.listen(0, "127.0.0.1");
    t.after(async () => {
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      );
      await disconnectPrisma();
    });
    await new Promise<void>((resolve, reject) => {
      server.once("listening", resolve);
      server.once("error", reject);
    });
    const address = server.address();
    assert(address && typeof address === "object");

    const [admin, teacherUser] = await Promise.all(
      (["ADMIN", "TEACHER"] as const).map((role) =>
        prisma.user.create({
          data: {
            fullName: role,
            email: `${randomUUID()}@test.invalid`,
            role,
            registrationStatus: "APPROVED",
          },
        }),
      ),
    );
    const teacher = await prisma.teacher.create({
      data: { userId: teacherUser.id },
    });
    const student = await prisma.student.create({
      data: {
        studentCode: randomUUID(),
        fullName: "Archived student",
        archivedAt: new Date(),
      },
    });
    const [history, missing] = await Promise.all(
      ["History", "Missing rate"].map(async (name) => {
        const targetClass = await prisma.class.create({
          data: { name, teacherId: teacher.id, archivedAt: new Date() },
        });
        return prisma.enrollment.create({
          data: {
            classId: targetClass.id,
            studentId: student.id,
            status: "DROPPED",
            periods: {
              create: [
                {
                  startedAt: new Date("2026-10-31T17:00:00Z"),
                  endedAt: new Date("2026-11-10T00:00:00Z"),
                },
                {
                  startedAt: new Date("2026-11-20T00:00:00Z"),
                  endedAt: new Date("2026-11-30T17:00:00Z"),
                },
              ],
            },
          },
        });
      }),
    );
    await prisma.classTuitionRate.createMany({
      data: [
        { classId: history.classId, effectiveMonth: "2026-10", amountVnd: 101 },
        { classId: history.classId, effectiveMonth: "2026-12", amountVnd: 900 },
      ],
    });

    async function session(
      enrollment: typeof history,
      instant: string,
      attendance?: "PRESENT" | "ABSENT",
      status: "COMPLETED" | "SCHEDULED" = "COMPLETED",
    ) {
      const startsAt = new Date(instant);
      return prisma.classSession.create({
        data: {
          classId: enrollment.classId,
          startsAt,
          endsAt: new Date(+startsAt + 3_600_000),
          status,
          attendance: attendance
            ? { create: { enrollmentId: enrollment.id, status: attendance } }
            : undefined,
        },
      });
    }
    const trialSession = await session(
      history,
      "2026-10-31T17:00:00Z",
      "PRESENT",
    );
    const billable = await session(history, "2026-11-20T00:00:00Z", "PRESENT");
    await session(history, "2026-10-31T16:59:59Z", "PRESENT");
    await session(history, "2026-11-10T00:00:00Z", "PRESENT");
    await session(history, "2026-11-30T17:00:00Z", "PRESENT");
    await session(history, "2026-11-03T00:00:00Z", "ABSENT");
    await session(history, "2026-11-04T00:00:00Z", "PRESENT", "SCHEDULED");
    const unmarked = await session(history, "2026-11-05T00:00:00Z");
    const missingPrice = await session(
      missing,
      "2026-11-05T00:00:00Z",
      "PRESENT",
    );
    const trial = await prisma.freeTrial.create({
      data: {
        enrollmentId: history.id,
        classId: history.classId,
        sessionId: trialSession.id,
        reason: "Fixture",
        createdById: admin.id,
      },
    });
    const code = await prisma.discountCode.create({
      data: {
        code: randomUUID().toUpperCase(),
        name: "Half",
        type: "PERCENTAGE",
        value: "50",
        globalUsageLimit: 1,
        createdById: admin.id,
        updatedById: admin.id,
      },
    });
    const token = await issueAccessToken(admin.id, "ADMIN");
    const teacherToken = await issueAccessToken(teacherUser.id, "TEACHER");
    const port = address.port;
    async function post(path: string, body: object, accessToken = token) {
      const response = await fetch(
        `http://127.0.0.1:${port}/api/tuition-invoices${path}`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${accessToken}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify(body),
        },
      );
      return { status: response.status, data: (await response.json()).data };
    }
    async function read(path: string, accessToken = token) {
      const response = await fetch(
        `http://127.0.0.1:${port}/api/tuition-invoices${path}`,
        {
          headers: { Authorization: `Bearer ${accessToken}` },
        },
      );
      return { status: response.status, data: (await response.json()).data };
    }
    const payload = {
      studentId: student.id,
      billingMonth: "2026-11",
      selectedDiscountId: code.id,
    };
    assert.equal((await post("", payload, teacherToken)).status, 403);
    assert.equal(
      (await post("", { ...payload, billingMonth: "2026-13" })).status,
      400,
    );

    const attempts = await Promise.all([post("", payload), post("", payload)]);
    assert.deepEqual(attempts.map(({ status }) => status).sort(), [201, 409]);
    const { data } = attempts.find(({ status }) => status === 201)!;
    assert.equal(data.status, "DRAFT");
    assert.equal(data.studentNameSnapshot, "Archived student");
    assert.deepEqual(
      [data.subtotalVnd, data.discountAmountVnd, data.totalVnd],
      ["101", "51", "50"],
    );
    assert.deepEqual(data.missingAttendance, [
      { enrollmentId: history.id, sessionId: unmarked.id },
    ]);
    assert.deepEqual(data.missingRates, [missing.classId]);
    assert.equal(data.items.length, 2);
    const priced = data.items.find(
      (item: { classId: string }) => item.classId === history.classId,
    );
    const unpriced = data.items.find(
      (item: { classId: string }) => item.classId === missing.classId,
    );
    assert.deepEqual(
      [
        priced.classNameSnapshot,
        priced.effectiveRateMonth,
        priced.ratePerSessionVnd,
        priced.attendedSessions,
        priced.freeTrialSessions,
        priced.billableSessions,
        priced.amountVnd,
      ],
      ["History", "2026-10", "101", 2, 1, 1, "101"],
    );
    assert.deepEqual(
      priced.sessions.map(
        (row: {
          sessionId: string;
          freeTrialId: string;
          amountVnd: string;
        }) => [row.sessionId, row.freeTrialId, row.amountVnd],
      ),
      [
        [trialSession.id, trial.id, "0"],
        [billable.id, null, "101"],
      ],
    );
    assert.equal(
      priced.sessions[0].sessionStartsAtSnapshot,
      "2026-10-31T17:00:00.000Z",
    );
    assert.equal(unpriced.ratePerSessionVnd, null);
    assert.equal(unpriced.sessions[0].sessionId, missingPrice.id);

    const finalize = `/${data.id}/finalize`;
    const review = { expectedRevision: data.draftRevision };
    assert.match(data.draftSourceHash, /^[a-f0-9]{64}$/);
    assert.equal((await post(finalize, review, teacherToken)).status, 403);
    assert.equal((await post(finalize, { expectedRevision: -1 })).status, 400);
    assert.equal((await post(finalize, review)).status, 409);
    const recalculate = `/${data.id}/recalculate`;
    await prisma.discountCode.update({
      where: { id: code.id },
      data: { isActive: false },
    });
    assert.equal((await post(recalculate, {})).status, 409);
    const unchanged = await prisma.tuitionInvoice.findUniqueOrThrow({
      where: { id: data.id },
    });
    assert.equal(unchanged.draftRevision, data.draftRevision);
    assert.equal(unchanged.totalVnd, 50n);

    await prisma.classTuitionRate.create({
      data: {
        classId: missing.classId,
        effectiveMonth: "2026-11",
        amountVnd: 20,
      },
    });
    await prisma.freeTrial.update({
      where: { id: trial.id },
      data: {
        revokedById: admin.id,
        revokedAt: new Date(),
        revocationReason: "Fixture",
      },
    });
    const fixed = await prisma.discountCode.create({
      data: {
        code: randomUUID().toUpperCase(),
        name: "Fixed",
        type: "FIXED_AMOUNT",
        value: "1000",
        createdById: admin.id,
        updatedById: admin.id,
      },
    });
    const refreshed = await post(recalculate, { selectedDiscountId: fixed.id });
    assert.equal(refreshed.status, 200);
    assert.equal(refreshed.data.id, data.id);
    assert(refreshed.data.draftRevision > data.draftRevision);
    assert.deepEqual(
      [
        refreshed.data.subtotalVnd,
        refreshed.data.discountAmountVnd,
        refreshed.data.totalVnd,
      ],
      ["222", "222", "0"],
    );
    assert.deepEqual(refreshed.data.missingRates, []);
    assert.equal(
      await prisma.discountRedemption.count({ where: { invoiceId: data.id } }),
      0,
    );
    const cleared = await post(recalculate, { selectedDiscountId: null });
    assert.equal(cleared.status, 200);
    assert.equal(cleared.data.selectedDiscountId, null);
    assert.equal(cleared.data.totalVnd, "222");

    await t.test(
      "M24.6 rejects stale revisions and changed sources without closing the draft",
      async () => {
        assert.equal((await post(finalize, review)).status, 409);
        await prisma.attendance.create({
          data: {
            enrollmentId: history.id,
            sessionId: unmarked.id,
            status: "ABSENT",
          },
        });
        assert.equal(
          (
            await post(finalize, {
              expectedRevision: cleared.data.draftRevision,
            })
          ).status,
          409,
        );
        const stillDraft = await prisma.tuitionInvoice.findUniqueOrThrow({
          where: { id: data.id },
        });
        assert.equal(stillDraft.status, "DRAFT");
        assert.equal(stillDraft.draftRevision, cleared.data.draftRevision);
        assert.equal(
          await prisma.discountRedemption.count({
            where: { invoiceId: data.id },
          }),
          0,
        );
      },
    );

    await t.test(
      "M24.6 finalizes once with audit fields and an immutable redemption snapshot",
      async () => {
        const draft = await post(recalculate, { selectedDiscountId: fixed.id });
        assert.equal(draft.status, 200);
        const payload = { expectedRevision: draft.data.draftRevision };
        const attempts = await Promise.all([
          post(finalize, payload),
          post(finalize, payload),
        ]);
        assert.deepEqual(
          attempts.map(({ status }) => status).sort(),
          [200, 409],
        );
        const { data: finalized } = attempts.find(
          ({ status }) => status === 200,
        )!;
        assert.equal(finalized.status, "FINALIZED");
        assert.equal(finalized.finalizedById, admin.id);
        assert.equal(finalized.draftRevision, draft.data.draftRevision);
        assert.equal(finalized.draftSourceHash, draft.data.draftSourceHash);
        assert.deepEqual(finalized.items, draft.data.items);
        assert.equal(finalized.selectedDiscountId, null);
        assert.equal(finalized.redemption.discountCodeId, fixed.id);
        assert.equal(finalized.redemption.valueSnapshot, "1000");
        assert.equal(finalized.redemption.discountAmountVnd, "222");
        assert.equal(finalized.redemption.appliedAt, finalized.finalizedAt);
        assert.equal(
          await prisma.discountRedemption.count({
            where: { invoiceId: data.id },
          }),
          1,
        );
        assert.equal((await post(recalculate, {})).status, 409);
      },
    );

    await t.test(
      "M24.7 voids once, keeps snapshots and creates one linked replacement",
      async () => {
        const voidPath = `/${data.id}/void`;
        const replacePath = `/${data.id}/replacement`;
        const finalized = await prisma.tuitionInvoice.findUniqueOrThrow({
          where: { id: data.id },
          include: { items: { include: { sessions: true } }, redemption: true },
        });
        assert.equal((await post(replacePath, {})).status, 409);
        assert.equal((await post(voidPath, { reason: " " })).status, 400);
        assert.equal(
          (await post(voidPath, { reason: "Correction" }, teacherToken)).status,
          403,
        );

        const reasons = { reason: "  Applied wrong tuition  " };
        const voids = await Promise.all([
          post(voidPath, reasons),
          post(voidPath, reasons),
        ]);
        assert.deepEqual(voids.map(({ status }) => status).sort(), [200, 409]);
        const { data: voided } = voids.find(({ status }) => status === 200)!;
        assert.equal(voided.status, "VOIDED");
        assert.equal(voided.voidedById, admin.id);
        assert.equal(voided.voidReason, "Applied wrong tuition");
        assert.equal(voided.finalizedById, finalized.finalizedById);
        assert.equal(voided.draftSourceHash, finalized.draftSourceHash);
        assert.equal(voided.discountAmountVnd, "222");
        assert.equal(voided.redemption.id, finalized.redemption?.id);
        assert.equal(voided.redemption.status, "REVERSED");
        assert.equal(voided.redemption.discountAmountVnd, "222");
        assert.equal(voided.redemption.reversedAt, voided.voidedAt);

        assert.equal(
          (
            await post("", {
              studentId: student.id,
              billingMonth: data.billingMonth,
            })
          ).status,
          409,
        );
        assert.equal((await post(replacePath, {}, teacherToken)).status, 403);
        assert.equal(
          (await post(replacePath, { studentId: randomUUID() })).status,
          400,
        );
        assert.equal(
          (await post(replacePath, { selectedDiscountId: randomUUID() }))
            .status,
          404,
        );
        assert.equal(
          await prisma.tuitionInvoice.count({
            where: { replacesInvoiceId: data.id },
          }),
          0,
        );

        await prisma.classTuitionRate.update({
          where: {
            classId_effectiveMonth: {
              classId: missing.classId,
              effectiveMonth: "2026-11",
            },
          },
          data: { amountVnd: 30 },
        });
        const replacements = await Promise.all([
          post(replacePath, {}),
          post(replacePath, {}),
        ]);
        assert.deepEqual(
          replacements.map(({ status }) => status).sort(),
          [201, 409],
        );
        const { data: replacement } = replacements.find(
          ({ status }) => status === 201,
        )!;
        assert.equal(replacement.status, "DRAFT");
        assert.equal(replacement.replacesInvoiceId, data.id);
        assert.equal(replacement.studentId, data.studentId);
        assert.equal(replacement.billingMonth, data.billingMonth);
        assert.notEqual(replacement.invoiceNumber, data.invoiceNumber);
        assert.equal(replacement.selectedDiscountId, null);
        assert.equal(replacement.totalVnd, "232");
        assert.equal(
          (await post(`/${replacement.id}/void`, reasons)).status,
          409,
        );
        assert.equal(
          (
            await post(`/${replacement.id}/finalize`, {
              expectedRevision: replacement.draftRevision,
            })
          ).status,
          200,
        );

        const previous = await prisma.tuitionInvoice.findUniqueOrThrow({
          where: { id: data.id },
          include: { items: { include: { sessions: true } } },
        });
        assert.deepEqual(previous.items, finalized.items);
        assert.equal(
          (await post(`/${replacement.id}/void`, reasons)).status,
          200,
        );
        assert.equal((await post(replacePath, {})).status, 409);
        const next = await post(`/${replacement.id}/replacement`, {});
        assert.equal(next.status, 201);
        assert.equal(next.data.replacesInvoiceId, replacement.id);

        const listPath = "?billingMonth=2026-11&page=1";
        assert.equal((await read(listPath, teacherToken)).status, 403);
        assert.equal(
          (await read(`/${replacement.id}`, teacherToken)).status,
          403,
        );
        assert.equal((await read("?billingMonth=2026-13")).status, 400);
        const month = await read(listPath);
        assert.equal(month.status, 200);
        const studentInvoices = month.data.items.filter(
          (row: { studentCodeSnapshot: string }) =>
            row.studentCodeSnapshot === student.studentCode,
        );
        assert.deepEqual(
          studentInvoices.map(
            (row: { id: string; status: string; totalVnd: string }) => [
              row.id,
              row.status,
              row.totalVnd,
            ],
          ),
          [
            [next.data.id, "DRAFT", "232"],
            [replacement.id, "VOIDED", "232"],
            [data.id, "VOIDED", "0"],
          ],
        );
        assert.equal(month.data.totalPages, 1);
        const originalDetail = await read(`/${data.id}`);
        assert.equal(originalDetail.status, 200);
        assert.equal(originalDetail.data.replacedById, replacement.id);
        assert.equal(originalDetail.data.redemption.status, "REVERSED");
        assert.equal(originalDetail.data.redemption.discountAmountVnd, "222");
        assert.equal((await read(`/${randomUUID()}`)).status, 404);
      },
    );

    await t.test(
      "M24.6 consumes one shared discount slot even for a zero-amount redemption",
      async () => {
        await prisma.discountCode.update({
          where: { id: code.id },
          data: { isActive: true },
        });
        const drafts = await Promise.all(
          [1, 2].map(async () => {
            const other = await prisma.student.create({
              data: {
                studentCode: randomUUID(),
                fullName: "Quota fixture",
              },
            });
            return post("", { ...payload, studentId: other.id });
          }),
        );
        assert.deepEqual(
          drafts.map(({ status }) => status),
          [201, 201],
        );
        const attempts = await Promise.all(
          drafts.map(({ data }) =>
            post(`/${data.id}/finalize`, {
              expectedRevision: data.draftRevision,
            }),
          ),
        );
        assert.deepEqual(
          attempts.map(({ status }) => status).sort(),
          [200, 409],
        );
        const loser =
          drafts[attempts.findIndex(({ status }) => status === 409)].data;
        assert.equal(
          (
            await post(`/${loser.id}/finalize`, {
              expectedRevision: loser.draftRevision,
            })
          ).status,
          409,
        );
        const redemptions = await prisma.discountRedemption.findMany({
          where: { discountCodeId: code.id },
        });
        assert.equal(redemptions.length, 1);
        assert.equal(redemptions[0].discountAmountVnd, 0n);
        const released = await post(`/${redemptions[0].invoiceId}/void`, {
          reason: "Correction",
        });
        assert.equal(released.status, 200);
        assert.equal(released.data.redemption.status, "REVERSED");
        assert.equal(released.data.redemption.discountAmountVnd, "0");

        assert.equal(
          (
            await prisma.tuitionInvoice.findUniqueOrThrow({
              where: { id: loser.id },
            })
          ).status,
          "DRAFT",
        );
        const retried = await post(`/${loser.id}/finalize`, {
          expectedRevision: loser.draftRevision,
        });
        assert.equal(retried.status, 200);
        const statuses = await prisma.discountRedemption.findMany({
          where: { discountCodeId: code.id },
          select: { status: true },
          orderBy: { status: "asc" },
        });
        assert.deepEqual(statuses, [
          { status: "APPLIED" },
          { status: "REVERSED" },
        ]);
      },
    );

    await t.test(
      "M24.9 limits exports to finalized invoices and the teacher's class scope",
      async () => {
        const billingMonth = "2026-12";
        const colleague = await prisma.user.create({
          data: {
            fullName: "Colleague",
            email: `${randomUUID()}@test.invalid`,
            role: "TEACHER",
            registrationStatus: "APPROVED",
          },
        });
        const colleagueProfile = await prisma.teacher.create({
          data: { userId: colleague.id },
        });
        const colleagueToken = await issueAccessToken(colleague.id, "TEACHER");
        const subjects = await Promise.all([
          prisma.class.create({
            data: { name: "=Owned class", teacherId: teacher.id },
          }),
          prisma.class.create({
            data: {
              name: "Other teacher private class",
              teacherId: colleagueProfile.id,
            },
          }),
        ]);
        for (const [i, subject] of subjects.entries()) {
          await prisma.classTuitionRate.create({
            data: {
              classId: subject.id,
              effectiveMonth: billingMonth,
              amountVnd: i === 0 ? 80_000 : 140_000,
            },
          });
        }
        async function makeInvoice(
          name: string,
          classes: readonly { id: string }[],
          day: number,
          close = true,
        ) {
          const pupil = await prisma.student.create({
            data: { studentCode: randomUUID(), fullName: name },
          });
          for (const subject of classes) {
            const enrollment = await prisma.enrollment.create({
              data: {
                classId: subject.id,
                studentId: pupil.id,
                periods: {
                  create: { startedAt: new Date("2026-12-01T00:00:00Z") },
                },
              },
            });
            await session(enrollment, `2026-12-${day}T07:00:00Z`, "PRESENT");
          }
          const draft = await post("", { studentId: pupil.id, billingMonth });
          assert.equal(draft.status, 201);
          if (close)
            assert.equal(
              (
                await post(`/${draft.data.id}/finalize`, {
                  expectedRevision: draft.data.draftRevision,
                })
              ).status,
              200,
            );
          return draft.data;
        }
        const [own, mixed, outside, draft, empty] = [
          await makeInvoice("Nguyễn Thị Ánh", [subjects[0]], 10),
          await makeInvoice("Shared pupil", subjects, 11),
          await makeInvoice("Unrelated pupil", [subjects[1]], 12),
          await makeInvoice("Draft pupil", [subjects[0]], 13, false),
          await makeInvoice("No classes pupil", [], 14),
        ];

        await prisma.class.update({
          where: { id: subjects[0].id },
          data: { name: "Renamed since finalization" },
        });
        await prisma.student.update({
          where: { id: own.studentId },
          data: { fullName: "Updated name" },
        });
        const send = (path: string, accessToken: string | null) =>
          fetch(`http://127.0.0.1:${port}/api/tuition-exports${path}`, {
            headers: accessToken
              ? { Authorization: `Bearer ${accessToken}` }
              : {},
          });
        const listPath = `/invoices?billingMonth=${billingMonth}&page=1`;
        const csvPath = `/monthly.csv?billingMonth=${billingMonth}`;
        const pdfPath = (id: string) => `/invoices/${id}/pdf`;
        assert.equal((await send(csvPath, null)).status, 401);
        const teacherList = await send(listPath, teacherToken);
        assert.deepEqual(
          (await teacherList.json()).data.items.map(
            (row: { id: string }) => row.id,
          ),
          [own.id],
        );
        const adminList = await send(listPath, token);
        assert.deepEqual(
          new Set(
            (await adminList.json()).data.items.map(
              (row: { id: string }) => row.id,
            ),
          ),
          new Set([own.id, mixed.id, outside.id, empty.id]),
        );

        for (const hidden of [mixed, outside, draft, empty]) {
          assert.equal(
            (await send(pdfPath(hidden.id), teacherToken)).status,
            404,
          );
        }
        assert.equal((await send(pdfPath(own.id), colleagueToken)).status, 404);
        const teacherPdf = await send(pdfPath(own.id), teacherToken);
        assert.equal(teacherPdf.status, 200);
        assert.match(
          teacherPdf.headers.get("content-type") ?? "",
          /^application\/pdf/,
        );
        assert.match(
          teacherPdf.headers.get("content-disposition") ?? "",
          /attachment/,
        );
        assert.equal(
          teacherPdf.headers.get("cache-control"),
          "private, no-store",
        );
        assert.match(
          Buffer.from(await teacherPdf.arrayBuffer())
            .subarray(0, 8)
            .toString(),
          /^%PDF-/,
        );
        assert.equal((await send(pdfPath(mixed.id), token)).status, 200);
        assert.equal((await send(pdfPath(draft.id), token)).status, 404);

        const teacherCsv = await send(csvPath, teacherToken);
        assert.equal(teacherCsv.status, 200);
        assert.match(
          teacherCsv.headers.get("content-type") ?? "",
          /^text\/csv/,
        );
        assert.match(
          teacherCsv.headers.get("content-disposition") ?? "",
          /attachment/,
        );
        const scoped = await teacherCsv.text();
        assert.match(scoped, /Class subtotal VND/);
        assert.match(scoped, /Shared pupil/);
        assert.match(scoped, /Nguyễn Thị Ánh/);
        assert.match(scoped, /"'=Owned class"/);
        assert.doesNotMatch(
          scoped,
          /Other teacher private class|Unrelated pupil|Draft pupil|220000|Renamed since finalization|Updated name|Discount VND/,
        );
        const all = await (await send(csvPath, token)).text();
        assert.match(all, /Subtotal VND/);
        assert.match(all, /Shared pupil.*"220000"/);
        assert.match(all, /Unrelated pupil/);
        assert.doesNotMatch(all, /Draft pupil/);

        assert.equal(
          (await post(`/${own.id}/void`, { reason: "Export regression" }))
            .status,
          200,
        );
        assert.equal((await send(pdfPath(own.id), token)).status, 404);
        assert.doesNotMatch(
          await (await send(csvPath, teacherToken)).text(),
          /Nguyễn Thị Ánh/,
        );
        await prisma.class.update({
          where: { id: subjects[1].id },
          data: { teacherId: teacher.id },
        });
        assert.equal((await send(pdfPath(mixed.id), teacherToken)).status, 200);
        assert.equal(
          (await send(pdfPath(outside.id), colleagueToken)).status,
          404,
        );
      },
    );

    await t.test(
      "M24.10 ledger routes validate the current role and active account",
      async () => {
        const protectedRoutes = [
          ["GET", "/tuition-invoices?billingMonth=2026-11"],
          ["POST", "/tuition-invoices"],
          ["GET", `/tuition-invoices/${data.id}`],
          ["POST", `/tuition-invoices/${data.id}/recalculate`],
          ["POST", `/tuition-invoices/${data.id}/finalize`],
          ["POST", `/tuition-invoices/${data.id}/void`],
          ["POST", `/tuition-invoices/${data.id}/replacement`],
          ["GET", "/discount-codes"],
          ["POST", "/discount-codes"],
          ["GET", `/discount-codes/${code.id}`],
          ["PATCH", `/discount-codes/${code.id}`],
          ["POST", `/enrollments/${history.id}/free-trials`],
          ["POST", `/free-trials/${trial.id}/revoke`],
        ] as const;
        const teacherWithAdminClaim = await issueAccessToken(
          teacherUser.id,
          "ADMIN",
        );
        async function request(
          method: string,
          path: string,
          accessToken?: string,
        ) {
          return fetch(`http://127.0.0.1:${port}/api${path}`, {
            method,
            headers: accessToken
              ? { Authorization: `Bearer ${accessToken}` }
              : {},
          });
        }
        for (const [method, path] of protectedRoutes) {
          const [anonymous, teacherClaim] = await Promise.all([
            request(method, path),
            request(method, path, teacherWithAdminClaim),
          ]);
          assert.equal(anonymous.status, 401, `${method} ${path}`);
          assert.equal(teacherClaim.status, 403, `${method} ${path}`);
        }

        const exports = "/tuition-exports/monthly.csv?billingMonth=2026-12";
        const unassigned = await prisma.user.create({
          data: {
            fullName: "Unassigned teacher",
            email: `${randomUUID()}@test.invalid`,
            role: "TEACHER",
            registrationStatus: "APPROVED",
          },
        });
        const unassignedToken = await issueAccessToken(
          unassigned.id,
          "TEACHER",
        );
        assert.equal(
          (await request("GET", exports, unassignedToken)).status,
          403,
        );
        await prisma.teacher.create({ data: { userId: unassigned.id } });
        assert.equal(
          (await request("GET", exports, unassignedToken)).status,
          200,
        );
        await prisma.user.update({
          where: { id: unassigned.id },
          data: { isActive: false },
        });
        for (const path of [
          exports,
          "/tuition-exports/invoices?billingMonth=2026-12",
          `/tuition-exports/invoices/${data.id}/pdf`,
        ]) {
          assert.equal(
            (await request("GET", path, unassignedToken)).status,
            401,
          );
        }
        assert.equal((await request("GET", exports, teacherToken)).status, 200);
      },
    );

    await t.test(
      "M24.10 redemption write failures roll back finalize and void",
      async () => {
        const pupil = await prisma.student.create({
          data: {
            studentCode: randomUUID(),
            fullName: "Atomic rollback fixture",
          },
        });
        const draft = await post("", {
          studentId: pupil.id,
          billingMonth: "2026-12",
          selectedDiscountId: fixed.id,
        });
        assert.equal(draft.status, 201);
        const invoiceId = String(draft.data.id);
        assert.match(invoiceId, /^[0-9a-f-]{36}$/);
        const { finalizeDraftInvoice, voidInvoice } =
          await import("../services/draft-invoice.js");
        const db = new Pool({ connectionString: url });
        const name = `reject_redemption_${randomUUID().replaceAll("-", "")}`;
        const parent = 'public."DiscountRedemption"';
        async function failWrite(
          operation: "INSERT" | "UPDATE",
          action: () => Promise<unknown>,
        ) {
          // Target only this fixture. The application uses another connection.
          await db.query(`
          CREATE TRIGGER ${name} BEFORE ${operation} ON ${parent}
          FOR EACH ROW WHEN (NEW."invoiceId" = '${invoiceId}'::uuid)
          EXECUTE FUNCTION public.${name}()
        `);
          try {
            await assert.rejects(
              action,
              /M24.10 fixture rejected redemption write/,
            );
          } finally {
            await db.query(`DROP TRIGGER ${name} ON ${parent}`);
          }
        }
        try {
          await db.query(`
          CREATE FUNCTION public.${name}() RETURNS trigger LANGUAGE plpgsql AS $$
          BEGIN RAISE EXCEPTION 'M24.10 fixture rejected redemption write'; END;
          $$
        `);
          const commit = () =>
            finalizeDraftInvoice(invoiceId, draft.data.draftRevision, admin.id);
          await failWrite("INSERT", commit);
          const afterFailedFinalize =
            await prisma.tuitionInvoice.findUniqueOrThrow({
              where: { id: invoiceId },
              include: { redemption: true },
            });
          assert.equal(afterFailedFinalize.status, "DRAFT");
          assert.equal(afterFailedFinalize.selectedDiscountId, fixed.id);
          assert.equal(afterFailedFinalize.finalizedAt, null);
          assert.equal(afterFailedFinalize.redemption, null);

          const finalized = await commit();
          assert.equal(finalized.status, "FINALIZED");
          const cancel = () =>
            voidInvoice(invoiceId, "Atomic rollback fixture", admin.id);
          await failWrite("UPDATE", cancel);
          const afterFailedVoid = await prisma.tuitionInvoice.findUniqueOrThrow(
            {
              where: { id: invoiceId },
              include: { redemption: true },
            },
          );
          assert.equal(afterFailedVoid.status, "FINALIZED");
          assert.equal(afterFailedVoid.voidedAt, null);
          assert.equal(afterFailedVoid.redemption?.status, "APPLIED");
          assert.equal(afterFailedVoid.redemption?.reversedAt, null);
          assert.equal((await cancel()).redemption?.status, "REVERSED");
        } finally {
          await db.query(`DROP FUNCTION IF EXISTS public.${name}()`);
          await db.end();
        }
      },
    );

    await t.test(
      "M24.10 recalculation and finalization cannot both accept the same review revision",
      async () => {
        const pupil = await prisma.student.create({
          data: {
            studentCode: randomUUID(),
            fullName: "Concurrent revision fixture",
          },
        });
        const draft = await post("", {
          studentId: pupil.id,
          billingMonth: "2026-12",
        });
        assert.equal(draft.status, 201);
        const id = String(draft.data.id);
        const recalculate = `/${id}/recalculate`;
        const finalize = `/${id}/finalize`;
        const expectedRevision = draft.data.draftRevision;
        const [updated, closed] = await Promise.all([
          post(recalculate, {}),
          post(finalize, { expectedRevision }),
        ]);
        assert.deepEqual([updated.status, closed.status].sort(), [200, 409]);
        const stored = await prisma.tuitionInvoice.findUniqueOrThrow({
          where: { id },
        });
        if (updated.status === 200) {
          assert.equal(stored.status, "DRAFT");
          assert(stored.draftRevision > expectedRevision);
          assert.equal(
            (await post(finalize, { expectedRevision: stored.draftRevision }))
              .status,
            200,
          );
        } else {
          assert.equal(stored.status, "FINALIZED");
          assert.equal(stored.draftRevision, expectedRevision);
        }
      },
    );
    await t.test(
      "M25 enforces payment scope, balance, history and invoice void guards",
      async () => {
        const otherUser = await prisma.user.create({
          data: {
            fullName: "M25 other teacher",
            email: `${randomUUID()}@test.invalid`,
            role: "TEACHER",
            registrationStatus: "APPROVED",
          },
        });
        const other = await prisma.teacher.create({
          data: { userId: otherUser.id },
        });
        const otherToken = await issueAccessToken(otherUser.id, "TEACHER");
        const billingMonth = "2026-12";
        const [ownClass, otherClass] = await Promise.all(
          [teacher.id, other.id].map((teacherId) =>
            prisma.class.create({
              data: {
                name: "M25 class",
                teacherId,
                tuitionRates: {
                  create: { effectiveMonth: billingMonth, amountVnd: 100_000 },
                },
              },
            }),
          ),
        );
        async function createInvoice(
          classIds: string[],
          day: number,
          finalize = true,
        ) {
          const pupil = await prisma.student.create({
            data: { fullName: "M25 fixture", studentCode: randomUUID() },
          });
          for (const classId of classIds) {
            const enrollment = await prisma.enrollment.create({
              data: {
                classId,
                studentId: pupil.id,
                periods: {
                  create: { startedAt: new Date("2026-12-01T00:00:00Z") },
                },
              },
            });
            await session(enrollment, `2026-12-${day}T08:00:00Z`, "PRESENT");
          }
          const draft = await post("", { studentId: pupil.id, billingMonth });
          assert.equal(draft.status, 201);
          if (finalize)
            assert.equal(
              (
                await post(`/${draft.data.id}/finalize`, {
                  expectedRevision: draft.data.draftRevision,
                })
              ).status,
              200,
            );
          return String(draft.data.id);
        }
        const own = await createInvoice([ownClass.id], 16);
        const mixed = await createInvoice([ownClass.id, otherClass.id], 17);
        const draft = await createInvoice([ownClass.id], 18, false);
        async function payment(
          path: string,
          body?: object,
          accessToken: string | null = token,
        ) {
          const response = await fetch(
            `http://127.0.0.1:${port}/api/tuition-payments${path}`,
            {
              method: body ? "POST" : "GET",
              headers: {
                ...(accessToken
                  ? { Authorization: `Bearer ${accessToken}` }
                  : {}),
                ...(body ? { "Content-Type": "application/json" } : {}),
              },
              body: body ? JSON.stringify(body) : undefined,
            },
          );
          return {
            status: response.status,
            data: (await response.json()).data,
          };
        }
        const teachers = await payment(
          `?billingMonth=${billingMonth}`,
          undefined,
          teacherToken,
        );
        assert.equal(teachers.status, 200);
        assert(
          teachers.data.items.some((item: { id: string }) => item.id === own),
        );
        assert(
          !teachers.data.items.some((item: { id: string }) =>
            [mixed, draft].includes(item.id),
          ),
        );
        const first = { requestId: randomUUID(), amountVnd: "30000" };
        assert.equal((await payment(`/${own}`, first, null)).status, 401);
        assert.equal((await payment(`/${own}`, first, otherToken)).status, 404);
        assert.equal(
          (await payment(`/${mixed}`, first, teacherToken)).status,
          404,
        );
        assert.equal(
          (await payment(`/${mixed}`, undefined, teacherToken)).status,
          404,
        );
        assert.equal((await payment(`/${draft}`, first)).status, 409);
        assert.equal(
          (await payment(`/${own}`, { ...first, amountVnd: "1.5" })).status,
          400,
        );
        const recorded = await payment(`/${own}`, first, teacherToken);
        assert.equal(recorded.status, 201);
        assert.equal(recorded.data.paidVnd, "30000");
        assert.equal(recorded.data.balanceVnd, "70000");
        assert.equal(
          (await payment(`/${own}`, first, teacherToken)).status,
          200,
        );
        assert.equal(
          (
            await payment(
              `/${own}`,
              { ...first, amountVnd: "30001" },
              teacherToken,
            )
          ).status,
          409,
        );
        const attempts = await Promise.all(
          [1, 2].map(() =>
            payment(`/${own}`, { requestId: randomUUID(), amountVnd: "60000" }),
          ),
        );
        assert.deepEqual(attempts.map((a) => a.status).sort(), [201, 409]);
        const balance = await payment(`/${own}`);
        assert.equal(balance.data.paidVnd, "90000");
        assert.equal(balance.data.balanceVnd, "10000");
        assert.equal(balance.data.payments.length, 2);
        assert.equal(
          (await post(`/${own}/void`, { reason: "M25 fixture" })).status,
          409,
        );
        const reverse = `/${own}/${first.requestId}/reverse`;
        assert.equal(
          (await payment(reverse, { reason: "Fixture" }, teacherToken)).status,
          403,
        );
        assert.equal((await payment(reverse, { reason: "  " })).status, 400);
        const reversed = await payment(reverse, { reason: "Correction" });
        assert.equal(reversed.status, 200);
        assert.equal(reversed.data.paidVnd, "60000");
        assert.equal(
          reversed.data.payments.find(
            (row: { id: string }) => row.id === first.requestId,
          ).reversalReason,
          "Correction",
        );
        assert.equal(
          (await payment(reverse, { reason: "Second reversal" })).status,
          409,
        );
        const otherPayment = balance.data.payments.find(
          (row: { id: string }) => row.id !== first.requestId,
        );
        assert.equal(
          (
            await payment(`/${own}/${otherPayment.id}/reverse`, {
              reason: "Fixture cleanup",
            })
          ).status,
          200,
        );
        assert.equal(
          (await post(`/${own}/void`, { reason: "M25 fixture" })).status,
          200,
        );
        const archived = await payment(`/${own}`);
        assert.equal(archived.data.status, "VOIDED");
        assert.equal(archived.data.paidVnd, "0");
        assert.equal(archived.data.balanceVnd, "0");
        assert.equal(archived.data.payments.length, 2);
        assert.equal(
          (
            await payment(`/${own}`, {
              requestId: randomUUID(),
              amountVnd: "1",
            })
          ).status,
          409,
        );
      },
    );
    await t.test(
      "M27 settings are personal and password changes revoke old tokens",
      async () => {
        const { hash } = await import("bcryptjs");
        const original = "test-original-2026";
        const replacement = "test-replacement-2026";
        const owner = await prisma.user.create({
          data: {
            role: "TEACHER",
            fullName: "Settings Owner",
            email: `${randomUUID()}@test.invalid`,
            passwordHash: await hash(original, 4),
          },
        });
        const oldToken = await issueAccessToken(owner.id, "TEACHER");
        const endpoint = `http://127.0.0.1:${port}/api/auth`;
        const call = (
          path: string,
          method: string,
          accessToken?: string,
          body?: object,
        ) =>
          fetch(endpoint + path, {
            method,
            headers: {
              "Content-Type": "application/json",
              ...(accessToken && { Authorization: `Bearer ${accessToken}` }),
            },
            body: body && JSON.stringify(body),
          });
        assert.equal(
          (await call("/me", "PATCH", undefined, { theme: "light" })).status,
          401,
        );
        assert.equal(
          (
            await call("/me", "PATCH", oldToken, {
              id: admin.id,
              role: "ADMIN",
            })
          ).status,
          400,
        );
        assert.equal(
          (await call("/me", "PATCH", oldToken, { language: "fr" })).status,
          400,
        );
        assert.equal(
          (
            await call("/me", "PATCH", oldToken, {
              fullName: " Nguyễn An ",
              theme: "light",
              language: "vi",
            })
          ).status,
          200,
        );
        const who = await (await call("/me", "GET", oldToken)).json();
        assert.equal(who.data.user.fullName, "Nguyễn An");
        assert.equal(who.data.user.theme, "light");
        assert.equal(who.data.user.language, "vi");
        assert.equal(who.data.user.role, "TEACHER");
        assert.equal(who.data.user.passwordHash, undefined);
        assert.equal(
          (await prisma.user.findUniqueOrThrow({ where: { id: admin.id } }))
            .language,
          "en",
        );
        assert.equal(
          (
            await call("/me/password", "POST", oldToken, {
              currentPassword: "wrong",
              newPassword: replacement,
            })
          ).status,
          403,
        );
        assert.equal(
          (
            await call("/me/password", "POST", oldToken, {
              currentPassword: original,
              newPassword: "ế".repeat(25),
            })
          ).status,
          400,
        );
        assert.equal(
          (
            await call("/me/password", "POST", oldToken, {
              currentPassword: original,
              newPassword: replacement,
            })
          ).status,
          204,
        );
        assert.equal((await call("/me", "GET", oldToken)).status, 401);
        assert.equal(
          (
            await call("/login", "POST", undefined, {
              email: owner.email,
              password: original,
            })
          ).status,
          401,
        );
        const login = await call("/login", "POST", undefined, {
          email: owner.email,
          password: replacement,
        });
        assert.equal(login.status, 200);
        const loginData = await login.json();
        assert.equal(
          (await call("/me", "GET", loginData.data.accessToken)).status,
          200,
        );
      },
    );

    await t.test(
      "M26 dashboard enforces class scope and uses marked completed attendance",
      async () => {
        const { getDashboard, dashboardWeek } =
          await import("../services/dashboard.js");
        const now = new Date("2031-03-10T00:00:00Z");
        const week = dashboardWeek(now, "this-week");
        assert.equal(week.from.toISOString(), "2031-03-09T17:00:00.000Z");
        assert.equal(week.to.toISOString(), "2031-03-16T17:00:00.000Z");
        const otherUser = await prisma.user.create({
          data: {
            role: "TEACHER",
            fullName: "Dashboard other teacher",
            email: `${randomUUID()}@test.invalid`,
            registrationStatus: "APPROVED",
          },
        });
        const otherTeacher = await prisma.teacher.create({
          data: { userId: otherUser.id },
        });
        const assignedUser = await prisma.user.create({
          data: {
            role: "TEACHER",
            fullName: "Dashboard assigned teacher",
            email: `${randomUUID()}@test.invalid`,
            registrationStatus: "APPROVED",
          },
        });
        const assignedTeacher = await prisma.teacher.create({
          data: { userId: assignedUser.id, employeeCode: randomUUID(), subject: "Math" },
        });
        const assignedToken = await issueAccessToken(
          assignedUser.id,
          "TEACHER",
        );
        const pupil = await prisma.student.create({
          data: { fullName: "Dashboard fixture", studentCode: randomUUID() },
        });
        const labels = ["M26 assigned", "M26 out of scope"];
        const times = [
          new Date("2031-03-09T16:59:59.999Z"),
          new Date("2031-03-09T17:00:00.000Z"),
          new Date("2031-03-09T18:00:00.000Z"),
          new Date("2031-03-11T01:00:00.000Z"),
        ];
        for (const [index, label] of labels.entries()) {
          const classroom = await prisma.class.create({
            data: {
              name: label,
              teacherId: index ? otherTeacher.id : assignedTeacher.id,
            },
          });
          const enrollment = await prisma.enrollment.create({
            data: {
              studentId: pupil.id,
              classId: classroom.id,
              periods: { create: { startedAt: week.from } },
            },
          });
          for (const [slot, startsAt] of times.entries()) {
            await prisma.classSession.create({
              data: {
                classId: classroom.id,
                startsAt,
                endsAt: new Date(+startsAt + 3_600_000),
                status: slot === 3 ? "SCHEDULED" : "COMPLETED",
                ...(slot === 2 && index === 0
                  ? {}
                  : {
                      attendance: {
                        create: {
                          enrollmentId: enrollment.id,
                          status:
                            slot === 0 || (index === 0 && slot === 1)
                              ? "PRESENT"
                              : "ABSENT",
                          markedAt: new Date("2031-03-09T19:00:00Z"),
                        },
                      },
                    }),
              },
            });
          }
        }
        const result = await getDashboard(
          {
            id: assignedUser.id,
            role: "TEACHER",
            teacherId: assignedTeacher.id,
            fullName: assignedUser.fullName,
            email: assignedUser.email,
          },
          "this-week",
          now,
        );
        assert.equal(result.students, 1);
        assert.equal(result.teachers, null);
        assert.equal(result.comparisonAttendance, null);
        assert.deepEqual(result.teacherProfile, {
          fullName: assignedUser.fullName, email: assignedUser.email, isActive: true,
          employeeCode: assignedTeacher.employeeCode, subject: "Math",
        });
        assert.deepEqual(result.attendance[0], {
          date: "2031-03-10",
          marked: 1,
          present: 1,
        });
        assert(result.attendance.slice(1).every((row) => row.marked === 0));
        assert.deepEqual(
          result.upcoming.map((item) => item.class.name),
          [labels[0]],
        );
        assert(result.activity.length >= 1);
        assert(result.activity.every((item) => item.className === labels[0]));
        const school = await getDashboard(
          {
            id: admin.id,
            role: "ADMIN",
            teacherId: null,
            fullName: admin.fullName,
            email: admin.email,
          },
          "this-week",
          now,
        );
        assert(school.teachers && school.teachers >= 2);
        assert.equal(school.teacherProfile, null);
        assert.deepEqual(school.comparisonAttendance?.at(-1), {
          date: "2031-03-09", marked: 2, present: 2,
        });
        assert.deepEqual(school.attendance[0], {
          date: "2031-03-10",
          marked: 3,
          present: 1,
        });
        assert.deepEqual(
          new Set(school.upcoming.map((item) => item.class.name)),
          new Set(labels),
        );
        const endpoint = `http://127.0.0.1:${port}/api/dashboard`;
        const { getDashboardNotifications } = await import("../services/dashboard-notifications.js");
        const notificationTime = new Date("2031-03-10T02:00:00Z");
        const teacherReminders = await getDashboardNotifications({
          id: assignedUser.id, role: "TEACHER", teacherId: assignedTeacher.id,
          email: assignedUser.email, fullName: assignedUser.fullName,
        }, notificationTime);
        assert.deepEqual(teacherReminders.map((item) => item.kind === "REGISTRATION" ? item.kind : item.className), [labels[0]]);
        await prisma.user.create({ data: {
          role: "STUDENT", fullName: "Pending dashboard registration", email: `${randomUUID()}@test.invalid`,
          registrationStatus: "PENDING", isActive: false,
        } });
        const adminReminders = await getDashboardNotifications({
          id: admin.id, role: "ADMIN", teacherId: null, email: admin.email, fullName: admin.fullName,
        }, notificationTime);
        assert.equal(adminReminders[0]?.kind, "REGISTRATION");
        assert.deepEqual(new Set(adminReminders.flatMap((item) => item.kind === "UPCOMING" ? [item.className] : [])), new Set(labels));
        assert.equal((await fetch(endpoint + "/notifications")).status, 401);
        assert.equal((await fetch(endpoint)).status, 401);
        assert.equal(
          (
            await fetch(endpoint + "?period=year", {
              headers: { Authorization: `Bearer ${assignedToken}` },
            })
          ).status,
          400,
        );
        const response = await fetch(endpoint + "?period=last-week", {
          headers: { Authorization: `Bearer ${assignedToken}` },
        });
        assert.equal(response.status, 200);
        assert.equal((await response.json()).data.teachers, null);
        const studentEndpoint = `http://127.0.0.1:${port}/api/students`;
        const adminAccess = await issueAccessToken(admin.id, "ADMIN");
        const code = `STU${Date.now()}`;
        const createStudent = (accessToken: string) => fetch(studentEndpoint, {
          method: "POST",
          headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
          body: JSON.stringify({ studentCode: code, fullName: "Học sinh kiểm thử nhật ký" }),
        });
        assert.equal((await createStudent(assignedToken)).status, 403);
        const createdStudent = await createStudent(adminAccess);
        assert.equal(createdStudent.status, 201);
        const student = (await createdStudent.json()).data;
        assert.equal((await createStudent(adminAccess)).status, 409);
        const audit = await prisma.systemActivity.findMany({ where: { entityId: student.id } });
        assert.equal(audit.length, 1);
        assert.equal(audit[0].actorId, admin.id);
        assert.equal(audit[0].entityName, student.fullName);
        const readDashboard = async (token: string) => {
          const result = await fetch(endpoint, { headers: { Authorization: `Bearer ${token}` } });
          assert.equal(result.status, 200);
          return (await result.json()).data.activity;
        };
        const adminActivity = await readDashboard(adminAccess);
        assert(adminActivity.some((event: { kind: string; studentName: string; actorName: string }) =>
          event.kind === "STUDENT_CREATED" && event.studentName === student.fullName && event.actorName === admin.fullName));
        const auditEndpoint = endpoint + "/activity";
        assert.equal((await fetch(auditEndpoint, {
          headers: { Authorization: `Bearer ${assignedToken}` },
        })).status, 403);
        const beforeRead = await prisma.systemActivity.count({ where: { entityId: student.id } });
        assert.equal((await fetch(studentEndpoint + "/" + student.id, {
          headers: { Authorization: `Bearer ${adminAccess}` },
        })).status, 200);
        assert.equal(await prisma.systemActivity.count({ where: { entityId: student.id } }), beforeRead);
        const patch = await fetch(studentEndpoint + "/" + student.id, {
          method: "PATCH",
          headers: { Authorization: `Bearer ${adminAccess}`, "Content-Type": "application/json" },
          body: JSON.stringify({ fullName: "Tên sau khi sửa", email: "private@test.invalid" }),
        });
        assert.equal(patch.status, 200);
        const changed = await prisma.systemActivity.findFirstOrThrow({
          where: { entityId: student.id, action: "UPDATE" },
        });
        assert.equal(changed.actorId, admin.id);
        assert.deepEqual(changed.changes, { fullName: { before: student.fullName, after: "Tên sau khi sửa" } });
        const auditResponse = await fetch(auditEndpoint + "?entityType=Student&action=UPDATE", {
          headers: { Authorization: `Bearer ${adminAccess}` },
        });
        assert.equal(auditResponse.status, 200);
        const auditList = (await auditResponse.json()).data.items;
        assert(auditList.some((row: { id: string }) => row.id === changed.id));
        const classroom = await prisma.class.findFirstOrThrow({ where: { name: labels[0] } });
        const mutation = (path: string, method: string, payload?: object) =>
          fetch(`http://127.0.0.1:${port}/api${path}`, {
            method, headers: { Authorization: `Bearer ${adminAccess}`, "Content-Type": "application/json" },
            body: payload && JSON.stringify(payload),
          });
        const enrollment = await mutation("/enrollments", "POST", { studentId: student.id, classId: classroom.id });
        assert.equal(enrollment.status, 201);
        const enrolled = await prisma.systemActivity.findFirstOrThrow({
          where: { actorId: admin.id, entityType: "Enrollment", action: "ENROLL", relatedName: classroom.name, entityName: "Tên sau khi sửa" },
        });
        assert.equal(enrolled.relatedName, classroom.name);
        const onboarded = await mutation("/teachers", "POST", {
          fullName: "Audit Teacher", email: `${randomUUID()}@test.invalid`, password: "Test-provisioning-123",
        });
        assert.equal(onboarded.status, 201);
        const newTeacher = (await onboarded.json()).data;
        assert.equal(await prisma.systemActivity.count({
          where: { entityId: newTeacher.id, entityType: "Teacher", action: "CREATE", actorId: admin.id },
        }), 1);
        assert.equal((await mutation("/students/" + student.id + "/archive", "PATCH")).status, 200);
        assert.equal(await prisma.systemActivity.count({
          where: { entityId: student.id, action: "ARCHIVE", actorId: admin.id },
        }), 1);
        const uncommittedId = randomUUID();
        await assert.rejects(prisma.$transaction(async (tx) => {
          await tx.student.create({ data: { id: uncommittedId, studentCode: randomUUID(), fullName: "Audit rollback" } });
          throw new Error("rollback audit fixture");
        }), /rollback audit fixture/);
        assert.equal(await prisma.systemActivity.count({ where: { entityId: uncommittedId } }), 0);
        const teacherActivity = await readDashboard(assignedToken);
        assert(!teacherActivity.some((event: { kind: string }) => event.kind === "STUDENT_CREATED"));

      },
    );
  },
);
