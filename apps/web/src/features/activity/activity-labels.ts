import type { Translate } from "../../lib/i18n";

export const entities = {
  User: "Account",
  Teacher: "Teacher",
  Student: "Student",
  Class: "Class",
  Enrollment: "Enrollment",
  EnrollmentPeriod: "Enrollment period",
  Schedule: "Recurring schedule",
  ClassSession: "Session",
  Attendance: "Attendance",
  Assessment: "Assessment",
  Grade: "Grade",
  ClassTuitionRate: "Tuition rate",
  RegistrationReview: "Registration review",
  EvaluationEntry: "Evaluation",
  TuitionInvoice: "Invoice",
  InvoiceItem: "Invoice item",
  InvoiceSessionSnapshot: "Invoice session",
  FreeTrial: "Free trial",
  DiscountCode: "Discount code",
  DiscountRedemption: "Discount use",
  TuitionPayment: "Tuition payment",
} as const;

export const actions = {
  CREATE: "Record created",
  UPDATE: "Updated",
  DELETE: "Deleted",
  ARCHIVE: "Archived",
  RESTORE: "Restored",
  ENROLL: "Enrolled",
  DROP: "Dropped",
  REASSIGN: "Reassigned",
  ACTIVATE: "Activated",
  DEACTIVATE: "Deactivated",
  CHANGE_PASSWORD: "Changed password",
  APPROVED: "Approved",
  REJECTED: "Rejected",
  PENDING: "Pending",
  COMPLETE: "Completed",
  CANCEL: "Cancelled",
  FINALIZE: "Finalized",
  VOID: "Voided",
  REVERSE: "Reversed",
} as const;

export function activityLabel(
  action: string,
  entityType: string,
  t: Translate,
) {
  const actionLabel = actions[action as keyof typeof actions] ?? action;
  const entityLabel =
    entities[entityType as keyof typeof entities] ?? entityType;
  return t("{action} · {entity}", {
    action: t(actionLabel),
    entity: t(entityLabel),
  });
}
