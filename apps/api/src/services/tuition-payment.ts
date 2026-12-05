import { Prisma } from "../../generated/prisma/client.js";
import { getPrisma } from "../lib/prisma.js";
import type { AuthUser } from "../middleware/require-auth.js";
import { HttpError } from "../utils/http-error.js";
import { lockInvoice } from "./draft-invoice.js";
import { invoiceClassScope } from "./tuition-export.js";

const visibleStatus = {
  OR: [{ status: "FINALIZED" }, { status: "VOIDED", payments: { some: {} } }],
} satisfies Prisma.TuitionInvoiceWhereInput;
const summaryFields = {
  id: true,
  invoiceNumber: true,
  billingMonth: true,
  status: true,
  studentNameSnapshot: true,
  studentCodeSnapshot: true,
  totalVnd: true,
} satisfies Prisma.TuitionInvoiceSelect;

export async function listPaymentInvoices(
  user: AuthUser,
  month: string,
  page: number,
) {
  const db = getPrisma();
  const where = {
    ...invoiceClassScope(user),
    ...visibleStatus,
    billingMonth: month,
  };
  const limit = 20;
  const [items, total] = await db.$transaction(
    [
      db.tuitionInvoice.findMany({
        where,
        select: summaryFields,
        skip: (page - 1) * limit,
        take: limit,
        orderBy: [{ studentNameSnapshot: "asc" }, { id: "asc" }],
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

async function history(
  tx: Prisma.TransactionClient,
  user: AuthUser,
  invoiceId: string,
) {
  const invoice = await tx.tuitionInvoice.findFirst({
    where: { id: invoiceId, ...invoiceClassScope(user), ...visibleStatus },
    select: {
      ...summaryFields,
      payments: {
        orderBy: [{ recordedAt: "desc" }, { id: "desc" }],
        select: {
          id: true,
          amountVnd: true,
          recordedAt: true,
          reversedAt: true,
          reversalReason: true,
          recordedBy: { select: { fullName: true } },
          reversedBy: { select: { fullName: true } },
        },
      },
    },
  });
  if (!invoice)
    throw new HttpError(404, "Invoice is not available for payment tracking.");
  const paid = invoice.payments.reduce(
    (sum, payment) => (payment.reversedAt ? sum : sum + payment.amountVnd),
    0n,
  );
  return {
    ...invoice,
    totalVnd: invoice.totalVnd.toString(),
    paidVnd: paid.toString(),
    balanceVnd:
      invoice.status === "VOIDED" ? "0" : (invoice.totalVnd - paid).toString(),
    payments: invoice.payments.map((payment) => ({
      ...payment,
      amountVnd: payment.amountVnd.toString(),
    })),
  };
}

export function getPaymentHistory(user: AuthUser, invoiceId: string) {
  return getPrisma().$transaction((tx) => history(tx, user, invoiceId), {
    isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
  });
}

async function lockPayableInvoice(
  tx: Prisma.TransactionClient,
  user: AuthUser,
  invoiceId: string,
) {
  const invoice = await lockInvoice(tx, invoiceId);
  if (user.role === "TEACHER") {
    // Keep class assignments stable from authorization until the payment commits.
    const classes = await tx.$queryRaw<{ teacherId: string }[]>`
      SELECT c."teacherId" FROM "Class" c
      JOIN "InvoiceItem" i ON i."classId"=c.id
      WHERE i."invoiceId"=${invoiceId}::uuid ORDER BY c.id FOR SHARE OF c
    `;
    if (
      !user.teacherId ||
      classes.length === 0 ||
      classes.some((c) => c.teacherId !== user.teacherId)
    )
      throw new HttpError(
        404,
        "Invoice is not available for payment tracking.",
      );
  }
  if (invoice.status !== "FINALIZED")
    throw new HttpError(409, "Only finalized invoices can accept payments.");
  return invoice;
}

export async function recordPayment(
  user: AuthUser,
  invoiceId: string,
  paymentId: string,
  amount: bigint,
) {
  try {
    return await getPrisma().$transaction(
      async (tx) => {
        const invoice = await lockPayableInvoice(tx, user, invoiceId);
        const previous = await tx.tuitionPayment.findUnique({
          where: { id: paymentId },
        });
        if (previous) {
          if (
            previous.invoiceId !== invoiceId ||
            previous.amountVnd !== amount ||
            previous.recordedById !== user.id
          )
            throw new HttpError(409, "This payment request was already used.");
          return { created: false, data: await history(tx, user, invoiceId) };
        }
        const { _sum } = await tx.tuitionPayment.aggregate({
          where: { invoiceId, reversedAt: null },
          _sum: { amountVnd: true },
        });
        if (amount <= 0n || amount > invoice.totalVnd - (_sum.amountVnd ?? 0n))
          throw new HttpError(409, "Payment exceeds the outstanding balance.");
        await tx.tuitionPayment.create({
          data: {
            id: paymentId,
            invoiceId,
            amountVnd: amount,
            recordedById: user.id,
          },
        });
        return { created: true, data: await history(tx, user, invoiceId) };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted },
    );
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    )
      throw new HttpError(409, "This payment request was already used.");
    throw error;
  }
}

export function reversePayment(
  user: AuthUser,
  invoiceId: string,
  paymentId: string,
  reason: string,
) {
  if (user.role !== "ADMIN") throw new HttpError(403, "Forbidden");
  return getPrisma().$transaction(
    async (tx) => {
      await lockPayableInvoice(tx, user, invoiceId);
      const payment = await tx.tuitionPayment.findFirst({
        where: { id: paymentId, invoiceId },
      });
      if (!payment) throw new HttpError(404, "Payment not found.");
      if (payment.reversedAt)
        throw new HttpError(409, "Payment was already reversed.");
      await tx.tuitionPayment.update({
        where: { id: paymentId },
        data: {
          reversedAt: new Date(
            Math.max(Date.now(), payment.recordedAt.getTime()),
          ),
          reversedById: user.id,
          reversalReason: reason,
        },
      });
      return history(tx, user, invoiceId);
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted },
  );
}
