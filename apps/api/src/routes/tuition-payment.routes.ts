import { Router } from "express";
import { z } from "zod";
import { requireAuth, requireRole } from "../middleware/require-auth.js";
import { monthBounds } from "../services/monthly-attendance.js";
import {
  getPaymentHistory,
  listPaymentInvoices,
  recordPayment,
  reversePayment,
} from "../services/tuition-payment.js";
import { valid } from "../utils/grade-class-scope.js";

const id = z.uuid();
const listFilters = z.strictObject({
  billingMonth: z.string().refine((value) => {
    try {
      monthBounds(value);
      return true;
    } catch {
      return false;
    }
  }),
  page: z.coerce.number().int().min(1).max(1_000_000).default(1),
});
const recordBody = z.strictObject({
  requestId: id,
  amountVnd: z
    .string()
    .regex(/^[1-9]\d{0,18}$/)
    .transform((value) => BigInt(value))
    .refine((amount) => amount <= 9_223_372_036_854_775_807n),
});
const reverseBody = z.strictObject({
  reason: z.string().trim().min(1).max(500),
});

export const tuitionPaymentRouter = Router();
tuitionPaymentRouter.use(requireAuth, requireRole("ADMIN", "TEACHER"));
tuitionPaymentRouter.get("/", async (req, res) => {
  const { billingMonth, page } = valid(
    listFilters,
    req.query,
    "Invalid payment filters.",
  );
  res.json({
    success: true,
    data: await listPaymentInvoices(req.authUser!, billingMonth, page),
  });
});
tuitionPaymentRouter.get("/:id", async (req, res) => {
  const invoiceId = valid(id, req.params.id, "Invalid invoice ID.");
  res.json({
    success: true,
    data: await getPaymentHistory(req.authUser!, invoiceId),
  });
});
tuitionPaymentRouter.post("/:id", async (req, res) => {
  const invoiceId = valid(id, req.params.id, "Invalid invoice ID.");
  const { requestId, amountVnd } = valid(
    recordBody,
    req.body,
    "Enter a positive whole VND amount.",
  );
  const result = await recordPayment(
    req.authUser!,
    invoiceId,
    requestId,
    amountVnd,
  );
  res
    .status(result.created ? 201 : 200)
    .json({ success: true, data: result.data });
});
tuitionPaymentRouter.post(
  "/:id/:paymentId/reverse",
  requireRole("ADMIN"),
  async (req, res) => {
    const invoiceId = valid(id, req.params.id, "Invalid invoice ID.");
    const paymentId = valid(id, req.params.paymentId, "Invalid payment ID.");
    const { reason } = valid(
      reverseBody,
      req.body,
      "A reversal reason is required.",
    );
    res.json({
      success: true,
      data: await reversePayment(req.authUser!, invoiceId, paymentId, reason),
    });
  },
);
