import { apiClient } from "../../lib/api-client";

export type InvoiceRow = {
  id: string;
  invoiceNumber: string;
  billingMonth: string;
  studentNameSnapshot: string;
  studentCodeSnapshot: string;
  status: "DRAFT" | "FINALIZED" | "VOIDED";
  totalVnd: string;
};

type DiscountType = "PERCENTAGE" | "FIXED_AMOUNT";

export type Invoice = InvoiceRow & {
  draftRevision: number;
  draftSourceHash: string | null;
  subtotalVnd: string;
  discountAmountVnd: string;
  selectedDiscountId: string | null;
  replacesInvoiceId: string | null;
  replacedById?: string | null;
  voidReason: string | null;
  voidedAt: string | null;
  finalizedAt: string | null;
  missingRates?: string[];
  missingAttendance?: { sessionId: string }[];
  redemption?: { codeSnapshot: string; status: "APPLIED" | "REVERSED" } | null;
  items: {
    id: string;
    classId: string;
    classNameSnapshot: string;
    ratePerSessionVnd: string | null;
    attendedSessions: number;
    freeTrialSessions: number;
    billableSessions: number;
    amountVnd: string;
    sessions: {
      id: string;
      sessionStartsAtSnapshot: string;
      billingType: "FREE_TRIAL" | "BILLABLE";
      amountVnd: string;
    }[];
  }[];
};

export type DiscountInput = {
  code: string;
  name: string;
  description: string | null;
  type: DiscountType;
  value: string;
  validFrom: string | null;
  validUntil: string | null;
  globalUsageLimit: number | null;
  perStudentUsageLimit: number | null;
  isActive: boolean;
};
export type Discount = DiscountInput & { id: string };

export type FreeTrial = {
  id: string;
  student: { fullName: string; studentCode: string };
  session: { startsAt: string };
  reason: string;
  isOverride: boolean;
  consumed: boolean;
  lockedByInvoice: boolean;
  revokedAt: string | null;
  revocationReason: string | null;
};

function write<T>(
  token: string,
  endpoint: string,
  body: object,
  method = "POST",
) {
  return apiClient<T>(endpoint, { token, method, body: JSON.stringify(body) });
}

const invoices = "/tuition-invoices";
export const invoiceMonth = (
  token: string,
  billingMonth: string,
  page: number,
) =>
  apiClient<{ items: InvoiceRow[]; totalPages: number }>(
    `${invoices}?${new URLSearchParams({ billingMonth, page: String(page) })}`,
    { token },
  );
export const getInvoice = (token: string, id: string) =>
  apiClient<Invoice>(`${invoices}/${id}`, { token });
export const createInvoice = (
  token: string,
  studentId: string,
  billingMonth: string,
  selectedDiscountId: string | null,
) =>
  write<Invoice>(token, invoices, {
    studentId,
    billingMonth,
    selectedDiscountId,
  });
export const recalculateInvoice = (
  token: string,
  id: string,
  selectedDiscountId: string | null,
) =>
  write<Invoice>(token, `${invoices}/${id}/recalculate`, {
    selectedDiscountId,
  });
export const finalizeInvoice = (
  token: string,
  id: string,
  expectedRevision: number,
) => write<Invoice>(token, `${invoices}/${id}/finalize`, { expectedRevision });
export const voidInvoice = (token: string, id: string, reason: string) =>
  write<Invoice>(token, `${invoices}/${id}/void`, { reason });
export const createReplacement = (
  token: string,
  id: string,
  selectedDiscountId: string | null,
) =>
  write<Invoice>(token, `${invoices}/${id}/replacement`, {
    selectedDiscountId,
  });

export const listDiscounts = (token: string) =>
  apiClient<Discount[]>("/discount-codes", { token });
export const saveDiscount = (
  token: string,
  input: DiscountInput,
  id?: string,
) =>
  write<Discount>(
    token,
    id ? `/discount-codes/${id}` : "/discount-codes",
    input,
    id ? "PATCH" : "POST",
  );

export const classTrials = (token: string, classId: string) =>
  apiClient<FreeTrial[]>(`/classes/${classId}/free-trials`, { token });
export const addTrial = (
  token: string,
  enrollmentId: string,
  sessionId: string,
  reason: string,
  isOverride: boolean,
) =>
  write<FreeTrial>(token, `/enrollments/${enrollmentId}/free-trials`, {
    sessionId,
    reason,
    isOverride,
  });
export const revokeTrial = (
  token: string,
  id: string,
  revocationReason: string,
) => write<FreeTrial>(token, `/free-trials/${id}/revoke`, { revocationReason });
