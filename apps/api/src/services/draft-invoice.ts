import { randomUUID } from "node:crypto";

import { Prisma } from "../../generated/prisma/client.js";
import { getPrisma } from "../lib/prisma.js";
import { HttpError } from "../utils/http-error.js";
import { getEligibleDiscountSnapshot } from "./discount-code.js";
import { monthBounds } from "./monthly-attendance.js";

export function draftDiscountAmount(
  subtotal: bigint,
  type: "PERCENTAGE" | "FIXED_AMOUNT",
  value: Prisma.Decimal,
): bigint {
  const [whole, fraction] = value.toFixed(4).split(".");
  const scaled = BigInt(whole + fraction);
  const amount =
    type === "FIXED_AMOUNT"
      ? scaled / 10_000n
      : (subtotal * scaled + 500_000n) / 1_000_000n;
  return amount > subtotal ? subtotal : amount;
}

type DraftRequest = { selectedDiscountId?: string | null } & (
  | { invoiceId: string }
  | { studentId: string; billingMonth: string; actorId: string }
);

async function calculate(tx: Prisma.TransactionClient, request: DraftRequest) {
  let invoice;
  if ("invoiceId" in request) {
    const [locked] = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT "id" FROM "TuitionInvoice" WHERE "id" = ${request.invoiceId}::uuid FOR UPDATE
    `;
    if (!locked) throw new HttpError(404, "Invoice not found.");
    invoice = await tx.tuitionInvoice.findUniqueOrThrow({
      where: { id: locked.id },
    });
    if (invoice.status !== "DRAFT")
      throw new HttpError(409, "Invoice is not a draft.");
  }

  const studentId =
    "studentId" in request ? request.studentId : invoice!.studentId;
  const billingMonth =
    "billingMonth" in request ? request.billingMonth : invoice!.billingMonth;
  const bounds = monthBounds(billingMonth);
  const student = await tx.student.findUnique({
    where: { id: studentId },
    select: { fullName: true, studentCode: true },
  });
  if (!student) throw new HttpError(404, "Student not found.");

  const overlappingPeriod = {
    startedAt: { lt: bounds.toExclusive },
    OR: [{ endedAt: null }, { endedAt: { gt: bounds.from } }],
  };
  const enrollments = await tx.enrollment.findMany({
    where: { studentId, periods: { some: overlappingPeriod } },
    orderBy: { classId: "asc" },
    select: {
      id: true,
      classId: true,
      periods: {
        where: overlappingPeriod,
        select: { startedAt: true, endedAt: true },
      },
      freeTrials: {
        where: {
          revokedAt: null,
          session: { startsAt: { gte: bounds.from, lt: bounds.toExclusive } },
        },
        select: { id: true, sessionId: true },
      },
      class: {
        select: {
          name: true,
          tuitionRates: {
            where: { effectiveMonth: { lte: billingMonth } },
            orderBy: { effectiveMonth: "desc" },
            take: 1,
            select: { effectiveMonth: true, amountVnd: true },
          },
          sessions: {
            where: {
              status: "COMPLETED",
              startsAt: { gte: bounds.from, lt: bounds.toExclusive },
            },
            orderBy: { startsAt: "asc" },
            select: {
              id: true,
              startsAt: true,
              attendance: {
                where: { enrollment: { studentId } },
                select: { enrollmentId: true, status: true },
              },
            },
          },
        },
      },
    },
  });

  const missingAttendance: Array<{ enrollmentId: string; sessionId: string }> =
    [];
  const missingRates: string[] = [];
  const items = [];
  let subtotalVnd = 0n;
  for (const enrollment of enrollments) {
    const [rate] = enrollment.class.tuitionRates;
    const rateVnd = BigInt(rate?.amountVnd ?? 0);
    const trials = new Map(
      enrollment.freeTrials.map((trial) => [trial.sessionId, trial.id]),
    );
    const sessions = [];
    let freeTrialSessions = 0;

    for (const session of enrollment.class.sessions) {
      if (
        !enrollment.periods.some(
          ({ startedAt, endedAt }) =>
            startedAt <= session.startsAt &&
            (endedAt === null || session.startsAt < endedAt),
        )
      )
        continue;

      const attendance = session.attendance.find(
        ({ enrollmentId }) => enrollmentId === enrollment.id,
      );
      if (!attendance)
        missingAttendance.push({
          enrollmentId: enrollment.id,
          sessionId: session.id,
        });
      if (attendance?.status !== "PRESENT") continue;

      const freeTrialId = trials.get(session.id) ?? null;
      if (freeTrialId) freeTrialSessions += 1;
      sessions.push({
        enrollmentId: enrollment.id,
        classId: enrollment.classId,
        sessionId: session.id,
        sessionStartsAtSnapshot: session.startsAt,
        billingType: freeTrialId
          ? ("FREE_TRIAL" as const)
          : ("BILLABLE" as const),
        freeTrialId,
        amountVnd: freeTrialId ? 0n : rateVnd,
      });
    }

    if (sessions.length === 0) continue;
    const billableSessions = sessions.length - freeTrialSessions;
    if (!rate && billableSessions > 0) missingRates.push(enrollment.classId);
    const amountVnd = rateVnd * BigInt(billableSessions);
    subtotalVnd += amountVnd;
    items.push({
      enrollmentId: enrollment.id,
      studentId,
      classId: enrollment.classId,
      classNameSnapshot: enrollment.class.name,
      effectiveRateMonth: rate?.effectiveMonth ?? null,
      ratePerSessionVnd: rate?.amountVnd ?? null,
      attendedSessions: sessions.length,
      freeTrialSessions,
      billableSessions,
      amountVnd,
      sessions,
    });
  }

  const selectedDiscountId =
    request.selectedDiscountId === undefined
      ? (invoice?.selectedDiscountId ?? null)
      : request.selectedDiscountId;
  const discount = selectedDiscountId
    ? await getEligibleDiscountSnapshot(
        tx,
        selectedDiscountId,
        studentId,
        new Date(),
      )
    : null;
  const discountAmountVnd = discount
    ? draftDiscountAmount(
        subtotalVnd,
        discount.typeSnapshot,
        discount.valueSnapshot,
      )
    : 0n;
  const totals = {
    subtotalVnd,
    discountAmountVnd,
    totalVnd: subtotalVnd - discountAmountVnd,
    selectedDiscountId,
    studentNameSnapshot: student.fullName,
    studentCodeSnapshot: student.studentCode,
  };

  if ("actorId" in request) {
    invoice = await tx.tuitionInvoice.create({
      data: {
        ...totals,
        studentId,
        billingMonth,
        invoiceNumber: randomUUID(),
        createdById: request.actorId,
      },
    });
  } else {
    const invoiceId = request.invoiceId;
    await tx.invoiceSessionSnapshot.deleteMany({
      where: { invoiceItem: { invoiceId } },
    });
    await tx.invoiceItem.deleteMany({ where: { invoiceId } });
    invoice = await tx.tuitionInvoice.update({
      where: { id: invoiceId },
      data: {
        ...totals,
        draftRevision: { increment: 1 },
        draftSourceHash: null,
        draftCalculatedAt: null,
      },
    });
  }

  for (const { sessions, ...item } of items) {
    const saved = await tx.invoiceItem.create({
      data: { ...item, invoiceId: invoice.id },
    });
    await tx.invoiceSessionSnapshot.createMany({
      data: sessions.map((session) => ({
        ...session,
        invoiceItemId: saved.id,
      })),
    });
  }

  const saved = await tx.tuitionInvoice.findUniqueOrThrow({
    where: { id: invoice.id },
    include: {
      items: {
        orderBy: { classId: "asc" },
        include: {
          sessions: {
            orderBy: [{ sessionStartsAtSnapshot: "asc" }, { sessionId: "asc" }],
          },
        },
      },
    },
  });
  return {
    ...saved,
    subtotalVnd: saved.subtotalVnd.toString(),
    discountAmountVnd: saved.discountAmountVnd.toString(),
    totalVnd: saved.totalVnd.toString(),
    selectedDiscount: discount && {
      ...discount,
      valueSnapshot: discount.valueSnapshot.toString(),
    },
    items: saved.items.map((item) => ({
      ...item,
      ratePerSessionVnd: item.ratePerSessionVnd?.toString() ?? null,
      amountVnd: item.amountVnd.toString(),
      sessions: item.sessions.map((session) => ({
        ...session,
        amountVnd: session.amountVnd.toString(),
      })),
    })),
    missingAttendance,
    missingRates,
  };
}

export async function calculateDraftInvoice(request: DraftRequest) {
  try {
    return await getPrisma().$transaction((tx) => calculate(tx, request), {
      isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError) {
      if (error.code === "P2002" && "studentId" in request) {
        throw new HttpError(
          409,
          "An active invoice already exists for this student and month.",
        );
      }
      if (error.code === "P2034") {
        throw new HttpError(
          409,
          "Invoice data changed concurrently. Please retry.",
        );
      }
    }
    throw error;
  }
}
