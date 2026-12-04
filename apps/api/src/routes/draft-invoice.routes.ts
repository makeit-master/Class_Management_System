import { Router } from "express";
import { z } from "zod";

import { requireAuth, requireRole } from "../middleware/require-auth.js";
import {
  calculateDraftInvoice,
  createReplacementDraft,
  finalizeDraftInvoice,
  voidInvoice,
} from "../services/draft-invoice.js";
import { monthBounds } from "../services/monthly-attendance.js";
import { valid } from "../utils/grade-class-scope.js";

const selection = z.strictObject({
  selectedDiscountId: z.uuid().nullable().optional(),
});
const createDraft = selection.extend({
  studentId: z.uuid(),
  billingMonth: z.string().refine((month) => {
    try {
      monthBounds(month);
      return true;
    } catch {
      return false;
    }
  }),
});

export const draftInvoiceRouter = Router();
draftInvoiceRouter.use(requireAuth, requireRole("ADMIN"));

draftInvoiceRouter.post("/", async (req, res) => {
  const body = valid(createDraft, req.body, "Invalid draft invoice payload.");
  const data = await calculateDraftInvoice({
    ...body,
    actorId: req.authUser!.id,
  });
  res.status(201).json({ success: true, data });
});

draftInvoiceRouter.post("/:id/recalculate", async (req, res) => {
  const invoiceId = valid(z.uuid(), req.params.id, "Invalid invoice ID.");
  const body = valid(
    selection,
    req.body ?? {},
    "Invalid invoice discount selection.",
  );
  const data = await calculateDraftInvoice({ invoiceId, ...body });
  res.json({ success: true, data });
});

const finalizeDraft = z.strictObject({
  expectedRevision: z.number().int().min(0).max(2_147_483_647),
});

draftInvoiceRouter.post("/:id/finalize", async (req, res) => {
  const invoiceId = valid(z.uuid(), req.params.id, "Invalid invoice ID.");
  const { expectedRevision } = valid(
    finalizeDraft,
    req.body,
    "Invalid finalize payload.",
  );
  const data = await finalizeDraftInvoice(
    invoiceId,
    expectedRevision,
    req.authUser!.id,
  );
  res.json({ success: true, data });
});

const voidBody = z.strictObject({ reason: z.string().trim().min(1) });

draftInvoiceRouter.post("/:id/void", async (req, res) => {
  const invoiceId = valid(z.uuid(), req.params.id, "Invalid invoice ID.");
  const { reason } = valid(voidBody, req.body, "A void reason is required.");
  const data = await voidInvoice(invoiceId, reason, req.authUser!.id);
  res.json({ success: true, data });
});

draftInvoiceRouter.post("/:id/replacement", async (req, res) => {
  const invoiceId = valid(z.uuid(), req.params.id, "Invalid invoice ID.");
  const { selectedDiscountId } = valid(
    selection,
    req.body ?? {},
    "Invalid replacement payload.",
  );
  const data = await createReplacementDraft(
    invoiceId,
    selectedDiscountId,
    req.authUser!.id,
  );
  res.status(201).json({ success: true, data });
});
