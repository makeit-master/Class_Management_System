import { Router } from "express";
import { z } from "zod";

import { requireAuth, requireRole } from "../middleware/require-auth.js";
import { monthBounds } from "../services/monthly-attendance.js";
import {
  listExportableInvoices,
  loadInvoiceForPdf,
  monthlyInvoiceCsv,
} from "../services/tuition-export.js";
import { renderInvoicePdf } from "../services/tuition-invoice-pdf.js";
import { valid } from "../utils/grade-class-scope.js";

const billingMonth = z.string().refine((month) => {
  try {
    monthBounds(month);
    return true;
  } catch {
    return false;
  }
});
const monthQuery = z.strictObject({ billingMonth });
const listQuery = monthQuery.extend({
  page: z.coerce.number().int().min(1).max(1_000_000).default(1),
});

export const tuitionExportRouter = Router();
tuitionExportRouter.use(
  requireAuth,
  requireRole("ADMIN", "TEACHER"),
  (_req, res, next) => {
    res.set("Cache-Control", "private, no-store");
    next();
  },
);

tuitionExportRouter.get("/invoices", async (req, res) => {
  const { billingMonth, page } = valid(
    listQuery,
    req.query,
    "Invalid invoice export filters.",
  );
  const data = await listExportableInvoices(req.authUser!, billingMonth, page);
  res.json({ success: true, data });
});

tuitionExportRouter.get("/invoices/:id/pdf", async (req, res) => {
  const id = valid(z.uuid(), req.params.id, "Invalid invoice ID.");
  const invoice = await loadInvoiceForPdf(req.authUser!, id);
  const pdf = await renderInvoicePdf(invoice);
  res
    .attachment(`classflow-invoice-${id}.pdf`)
    .type("application/pdf")
    .send(pdf);
});

tuitionExportRouter.get("/monthly.csv", async (req, res) => {
  const { billingMonth } = valid(
    monthQuery,
    req.query,
    "Invalid invoice export month.",
  );
  const csv = await monthlyInvoiceCsv(req.authUser!, billingMonth);
  res
    .attachment(`classflow-tuition-${billingMonth}.csv`)
    .type("text/csv")
    .send(csv);
});
