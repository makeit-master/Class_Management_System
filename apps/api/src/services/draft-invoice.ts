import { createHash, randomUUID } from "node:crypto";

import { Prisma } from "../../generated/prisma/client.js";
import { getPrisma } from "../lib/prisma.js";
import { HttpError } from "../utils/http-error.js";
import {
  getEligibleDiscountSnapshot,
  lockDiscountCode,
} from "./discount-code.js";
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
  | {
      studentId: string;
      billingMonth: string;
      actorId: string;
    }
);

function throwInvoiceWriteError(error: unknown): never {
  const adapterError =
    error instanceof Prisma.PrismaClientKnownRequestError
      ? error.meta?.driverAdapterError
      : error;
  const cause =
    adapterError instanceof Error
      ? (adapterError.cause as { originalCode?: string } | undefined)
      : undefined;
  if (
    (error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2034") ||
    cause?.originalCode === "40001" ||
    cause?.originalCode === "40P01"
  ) {
    throw new HttpError(
      409,
      "Invoice data changed concurrently. Please retry.",
    );
  }
  throw error;
}

export async function lockInvoice(
  tx: Prisma.TransactionClient,
  invoiceId: string,
) {
  const [locked] = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT "id" FROM "TuitionInvoice" WHERE "id" = ${invoiceId}::uuid FOR UPDATE
  `;
  if (!locked) throw new HttpError(404, "Invoice not found.");
  return tx.tuitionInvoice.findUniqueOrThrow({ where: { id: invoiceId } });
}

async function lockDraft(tx: Prisma.TransactionClient, invoiceId: string) {
  const invoice = await lockInvoice(tx, invoiceId);
  if (invoice.status !== "DRAFT")
    throw new HttpError(409, "Invoice is not a draft.");
  return invoice;
}

async function readCalculation(
  tx: Prisma.TransactionClient,
  studentId: string,
  billingMonth: string,
  selectedDiscountId: string | null,
  clock = () => new Date(),
) {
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
  const attendanceSource = [];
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
      attendanceSource.push({
        enrollmentId: enrollment.id,
        sessionId: session.id,
        startsAt: session.startsAt,
        status: attendance?.status ?? null,
      });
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

  const discount = selectedDiscountId
    ? await getEligibleDiscountSnapshot(
        tx,
        selectedDiscountId,
        studentId,
        clock,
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

  return {
    items,
    totals,
    discount,
    attendanceSource,
    missingAttendance,
    missingRates,
  };
}

function sourceHash(source: unknown) {
  const canonical = JSON.stringify(source, (_key, value: unknown) => {
    if (typeof value === "bigint") return value.toString();
    if (value && typeof value === "object" && !Array.isArray(value)) {
      return Object.fromEntries(
        Object.entries(value).sort(([left], [right]) =>
          left < right ? -1 : left > right ? 1 : 0,
        ),
      );
    }
    return value;
  });
  return createHash("sha256").update(canonical).digest("hex");
}

const invoiceDetail = {
  items: {
    orderBy: { classId: "asc" },
    include: {
      sessions: {
        orderBy: [{ sessionStartsAtSnapshot: "asc" }, { sessionId: "asc" }],
      },
    },
  },
} satisfies Prisma.TuitionInvoiceInclude;

async function readInvoiceDetail(tx: Prisma.TransactionClient, id: string) {
  return tx.tuitionInvoice.findUniqueOrThrow({
    where: { id },
    include: invoiceDetail,
  });
}

function invoiceDto(saved: Awaited<ReturnType<typeof readInvoiceDetail>>) {
  return {
    ...saved,
    subtotalVnd: saved.subtotalVnd.toString(),
    discountAmountVnd: saved.discountAmountVnd.toString(),
    totalVnd: saved.totalVnd.toString(),
    items: saved.items.map((item) => ({
      ...item,
      ratePerSessionVnd: item.ratePerSessionVnd?.toString() ?? null,
      amountVnd: item.amountVnd.toString(),
      sessions: item.sessions.map((session) => ({
        ...session,
        amountVnd: session.amountVnd.toString(),
      })),
    })),
  };
}

function redemptionDto(
  redemption: Prisma.DiscountRedemptionGetPayload<object> | null,
) {
  return (
    redemption && {
      ...redemption,
      valueSnapshot: redemption.valueSnapshot.toString(),
      discountAmountVnd: redemption.discountAmountVnd.toString(),
    }
  );
}

async function calculate(
  tx: Prisma.TransactionClient,
  request: DraftRequest,
  replacesInvoiceId?: string,
) {
  let invoice =
    "invoiceId" in request ? await lockDraft(tx, request.invoiceId) : null;
  const studentId =
    "studentId" in request ? request.studentId : invoice!.studentId;
  const billingMonth =
    "billingMonth" in request ? request.billingMonth : invoice!.billingMonth;
  if ("actorId" in request && !replacesInvoiceId) {
    const prior = await tx.tuitionInvoice.findFirst({
      where: { studentId, billingMonth },
      select: { id: true },
    });
    if (prior)
      throw new HttpError(
        409,
        "An invoice already exists for this student and month. Use the replacement workflow for a voided invoice.",
      );
  }

  const selectedDiscountId =
    request.selectedDiscountId === undefined
      ? (invoice?.selectedDiscountId ?? null)
      : request.selectedDiscountId;
  const calculation = await readCalculation(
    tx,
    studentId,
    billingMonth,
    selectedDiscountId,
  );
  const { totals, items, discount, missingAttendance, missingRates } =
    calculation;

  if ("actorId" in request) {
    invoice = await tx.tuitionInvoice.create({
      data: {
        ...totals,
        studentId,
        billingMonth,
        invoiceNumber: randomUUID(),
        createdById: request.actorId,
        replacesInvoiceId,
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

  await tx.tuitionInvoice.update({
    where: { id: invoice.id },
    data: {
      draftSourceHash: sourceHash(calculation),
      draftCalculatedAt: new Date(),
    },
  });
  return {
    ...invoiceDto(await readInvoiceDetail(tx, invoice.id)),
    selectedDiscount: discount && {
      ...discount,
      valueSnapshot: discount.valueSnapshot.toString(),
    },
    missingAttendance,
    missingRates,
  };
}

export async function finalizeDraftInvoice(
  invoiceId: string,
  expectedRevision: number,
  actorId: string,
) {
  try {
    return await getPrisma().$transaction(
      async (tx) => {
        const invoice = await lockDraft(tx, invoiceId);
        const review =
          "Draft changed. Recalculate and review before finalizing.";
        if (
          invoice.draftRevision !== expectedRevision ||
          !invoice.draftSourceHash
        )
          throw new HttpError(409, review);

        // Coordinate trial designation/revocation with finalization in enrollment order.
        await tx.$queryRaw`
        SELECT "id" FROM "Enrollment" WHERE "studentId" = ${invoice.studentId}
        ORDER BY "id" FOR UPDATE
      `;
        let discountCheckedAt: Date | undefined;
        const calculation = await readCalculation(
          tx,
          invoice.studentId,
          invoice.billingMonth,
          invoice.selectedDiscountId,
          () => (discountCheckedAt = new Date()),
        );
        if (sourceHash(calculation) !== invoice.draftSourceHash)
          throw new HttpError(409, review);
        if (calculation.missingRates.length > 0)
          throw new HttpError(
            409,
            "A billable session is missing a tuition rate.",
          );

        const stored = await readInvoiceDetail(tx, invoiceId);
        const storedItems = stored.items.map(
          ({ id: _id, invoiceId: _invoiceId, sessions, ...item }) => ({
            ...item,
            sessions: sessions.map(
              ({ id: _snapshotId, invoiceItemId: _itemId, ...session }) =>
                session,
            ),
          }),
        );
        const storedTotals = {
          subtotalVnd: invoice.subtotalVnd,
          discountAmountVnd: invoice.discountAmountVnd,
          totalVnd: invoice.totalVnd,
          selectedDiscountId: invoice.selectedDiscountId,
          studentNameSnapshot: invoice.studentNameSnapshot,
          studentCodeSnapshot: invoice.studentCodeSnapshot,
        };
        if (
          sourceHash({ items: storedItems, totals: storedTotals }) !==
          sourceHash({ items: calculation.items, totals: calculation.totals })
        )
          throw new HttpError(409, review);

        const finalizedAt = discountCheckedAt ?? new Date();
        await tx.tuitionInvoice.update({
          where: { id: invoiceId },
          data: {
            status: "FINALIZED",
            finalizedById: actorId,
            finalizedAt,
            selectedDiscountId: null,
          },
        });
        const redemption =
          calculation.discount &&
          (await tx.discountRedemption.create({
            data: {
              ...calculation.discount,
              invoiceId,
              studentId: invoice.studentId,
              discountAmountVnd: invoice.discountAmountVnd,
              appliedAt: finalizedAt,
            },
          }));
        return {
          ...invoiceDto(await readInvoiceDetail(tx, invoiceId)),
          redemption: redemptionDto(redemption),
        };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
  } catch (error) {
    throwInvoiceWriteError(error);
  }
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
    }
    throwInvoiceWriteError(error);
  }
}

export async function voidInvoice(
  invoiceId: string,
  reason: string,
  actorId: string,
) {
  try {
    return await getPrisma().$transaction(
      async (tx) => {
        const invoice = await lockInvoice(tx, invoiceId);
        if (invoice.status !== "FINALIZED" || !invoice.finalizedAt)
          throw new HttpError(409, "Only finalized invoices can be voided.");

        const activePayment = await tx.tuitionPayment.findFirst({
          where: { invoiceId, reversedAt: null },
          select: { id: true },
        });
        if (activePayment)
          throw new HttpError(
            409,
            "Reverse active payments before voiding this invoice.",
          );

        const redemption = await tx.discountRedemption.findUnique({
          where: { invoiceId },
        });
        if (redemption) await lockDiscountCode(tx, redemption.discountCodeId);
        if (!redemption && invoice.discountAmountVnd > 0n)
          throw new HttpError(409, "Invoice discount history is incomplete.");

        const voidedAt = new Date(
          Math.max(Date.now(), invoice.finalizedAt.getTime()),
        );
        await tx.tuitionInvoice.update({
          where: { id: invoiceId },
          data: {
            status: "VOIDED",
            voidedAt,
            voidedById: actorId,
            voidReason: reason,
          },
        });
        const reversed =
          redemption &&
          (await tx.discountRedemption.update({
            where: { id: redemption.id, status: "APPLIED" },
            data: { status: "REVERSED", reversedAt: voidedAt },
          }));
        return {
          ...invoiceDto(await readInvoiceDetail(tx, invoiceId)),
          redemption: redemptionDto(reversed),
        };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted },
    );
  } catch (error) {
    throwInvoiceWriteError(error);
  }
}

export async function createReplacementDraft(
  invoiceId: string,
  selectedDiscountId: string | null | undefined,
  actorId: string,
) {
  try {
    return await getPrisma().$transaction(
      async (tx) => {
        const original = await lockInvoice(tx, invoiceId);
        if (original.status !== "VOIDED")
          throw new HttpError(409, "Only voided invoices can be replaced.");

        const existing = await tx.tuitionInvoice.findUnique({
          where: { replacesInvoiceId: invoiceId },
          select: { id: true },
        });
        if (existing)
          throw new HttpError(409, "This invoice already has a replacement.");

        return calculate(
          tx,
          {
            studentId: original.studentId,
            billingMonth: original.billingMonth,
            selectedDiscountId,
            actorId,
          },
          original.id,
        );
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    )
      throw new HttpError(
        409,
        "A replacement or another active invoice already exists.",
      );
    throwInvoiceWriteError(error);
  }
}

export async function listInvoices(billingMonth: string, page: number) {
  const db = getPrisma();
  const limit = 20;
  const where = { billingMonth };
  const [items, total] = await db.$transaction(
    [
      db.tuitionInvoice.findMany({
        where,
        select: {
          id: true,
          invoiceNumber: true,
          billingMonth: true,
          studentNameSnapshot: true,
          studentCodeSnapshot: true,
          status: true,
          totalVnd: true,
        },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        skip: (page - 1) * limit,
        take: limit,
      }),
      db.tuitionInvoice.count({ where }),
    ],
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
  );
  return {
    items: items.map((item) => ({
      ...item,
      totalVnd: item.totalVnd.toString(),
    })),
    totalPages: Math.ceil(total / limit),
  };
}

export async function getInvoice(invoiceId: string) {
  const saved = await getPrisma().tuitionInvoice.findUnique({
    where: { id: invoiceId },
    include: {
      ...invoiceDetail,
      redemption: true,
      replacedBy: { select: { id: true } },
    },
  });
  if (!saved) throw new HttpError(404, "Invoice not found.");
  const { redemption, replacedBy, ...invoice } = saved;
  return {
    ...invoiceDto(invoice),
    redemption: redemptionDto(redemption),
    replacedById: replacedBy?.id ?? null,
    missingRates: invoice.items
      .filter(
        (item) => item.ratePerSessionVnd === null && item.billableSessions > 0,
      )
      .map((item) => item.classId),
  };
}
