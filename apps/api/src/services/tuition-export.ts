import { Prisma } from "../../generated/prisma/client.js";
import { getPrisma } from "../lib/prisma.js";
import type { AuthUser } from "../middleware/require-auth.js";
import { HttpError } from "../utils/http-error.js";

export function invoiceClassScope(
  user: AuthUser,
): Prisma.TuitionInvoiceWhereInput {
  if (user.role === "ADMIN") return {};
  if (!user.teacherId) throw new HttpError(403, "Teacher profile required.");
  return {
    items: {
      some: {},
      every: { enrollment: { class: { teacherId: user.teacherId } } },
    },
  };
}

const exportSelection = {
  id: true,
  invoiceNumber: true,
  billingMonth: true,
  studentNameSnapshot: true,
  studentCodeSnapshot: true,
  finalizedAt: true,
  subtotalVnd: true,
  discountAmountVnd: true,
  totalVnd: true,
} satisfies Prisma.TuitionInvoiceSelect;

const lineSelection = {
  classNameSnapshot: true,
  attendedSessions: true,
  freeTrialSessions: true,
  billableSessions: true,
  ratePerSessionVnd: true,
  amountVnd: true,
} satisfies Prisma.InvoiceItemSelect;

export async function listExportableInvoices(
  user: AuthUser,
  billingMonth: string,
  page: number,
) {
  const db = getPrisma();
  const limit = 20;
  const where: Prisma.TuitionInvoiceWhereInput = {
    ...invoiceClassScope(user),
    status: "FINALIZED",
    billingMonth,
  };
  const [items, total] = await db.$transaction(
    [
      db.tuitionInvoice.findMany({
        where,
        select: {
          id: true,
          invoiceNumber: true,
          studentNameSnapshot: true,
          studentCodeSnapshot: true,
          totalVnd: true,
        },
        orderBy: [{ studentNameSnapshot: "asc" }, { id: "asc" }],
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

export async function loadInvoiceForPdf(user: AuthUser, invoiceId: string) {
  const where: Prisma.TuitionInvoiceWhereInput = {
    ...invoiceClassScope(user),
    status: "FINALIZED",
    id: invoiceId,
  };
  const invoice = await getPrisma().$transaction(
    (tx) =>
      tx.tuitionInvoice.findFirst({
        where,
        select: {
          ...exportSelection,
          items: { orderBy: { classId: "asc" }, select: lineSelection },
          redemption: { select: { codeSnapshot: true } },
        },
      }),
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
  );
  if (!invoice) throw new HttpError(404, "Finalized invoice not available.");
  return invoice;
}

function csvCell(value: string | bigint | number | null) {
  let cell = value?.toString() ?? "";
  // Quoting keeps field boundaries intact. The apostrophe also neutralizes formulas in spreadsheets.
  if (
    /^[\s\u0000-\u001f]*[=+@\-＝＋＠－]/u.test(cell) ||
    /^[\t\r\n]/.test(cell)
  )
    cell = `'${cell}`;
  return `"${cell.replaceAll('"', '""')}"`;
}

const commonColumns = [
  "Month",
  "Invoice number",
  "Student code",
  "Student name",
];
const finalizedDate = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Asia/Ho_Chi_Minh",
  dateStyle: "short",
});

export function formatFinalizationDate(value: Date | null) {
  return value ? finalizedDate.format(value) : "";
}

export async function monthlyInvoiceCsv(user: AuthUser, billingMonth: string) {
  const db = getPrisma();
  const admin = user.role === "ADMIN";
  const columns = admin
    ? [
        ...commonColumns,
        "Finalized date (Vietnam)",
        "Subtotal VND",
        "Discount VND",
        "Total VND",
      ]
    : [
        ...commonColumns,
        "Class",
        "Attended",
        "Free trial",
        "Billable",
        "Rate per session VND",
        "Class subtotal VND",
      ];
  const rows: (string | bigint | number | null)[][] = [columns];

  if (admin) {
    const invoices = await db.tuitionInvoice.findMany({
      where: { status: "FINALIZED", billingMonth },
      select: exportSelection,
      orderBy: [{ studentNameSnapshot: "asc" }, { id: "asc" }],
    });
    for (const invoice of invoices)
      rows.push([
        invoice.billingMonth,
        invoice.invoiceNumber,
        invoice.studentCodeSnapshot,
        invoice.studentNameSnapshot,
        formatFinalizationDate(invoice.finalizedAt),
        invoice.subtotalVnd,
        invoice.discountAmountVnd,
        invoice.totalVnd,
      ]);
  } else {
    if (!user.teacherId) throw new HttpError(403, "Teacher profile required.");
    const teacherId = user.teacherId;
    const lines = await db.$transaction(
      (tx) =>
        tx.invoiceItem.findMany({
          where: {
            enrollment: { class: { teacherId } },
            invoice: { status: "FINALIZED", billingMonth },
          },
          select: {
            ...lineSelection,
            invoice: {
              select: {
                billingMonth: true,
                invoiceNumber: true,
                studentCodeSnapshot: true,
                studentNameSnapshot: true,
              },
            },
          },
          orderBy: [
            { classNameSnapshot: "asc" },
            { invoice: { studentNameSnapshot: "asc" } },
            { id: "asc" },
          ],
        }),
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
    for (const { invoice, ...line } of lines)
      rows.push([
        invoice.billingMonth,
        invoice.invoiceNumber,
        invoice.studentCodeSnapshot,
        invoice.studentNameSnapshot,
        line.classNameSnapshot,
        line.attendedSessions,
        line.freeTrialSessions,
        line.billableSessions,
        line.ratePerSessionVnd,
        line.amountVnd,
      ]);
  }
  return (
    "\uFEFF" +
    rows.map((row) => row.map(csvCell).join(",")).join("\r\n") +
    "\r\n"
  );
}
