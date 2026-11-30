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
