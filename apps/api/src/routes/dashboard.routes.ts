import { Router } from "express";
import { z } from "zod";
import { requireAuth, requireRole } from "../middleware/require-auth.js";
import { listSystemActivity } from "../services/system-activity.js";
import { getDashboard } from "../services/dashboard.js";
import { getDashboardNotifications } from "../services/dashboard-notifications.js";
import { valid } from "../utils/grade-class-scope.js";

const filters = z.strictObject({
  period: z.enum(["this-week", "last-week"]).default("this-week"),
});

const activityFilters = z
  .strictObject({
    page: z.coerce.number().int().min(1).max(10000).default(1),
    actor: z.string().trim().min(1).max(120).optional(),
    entityType: z
      .string()
      .regex(/^[A-Za-z]+$/)
      .max(30)
      .optional(),
    action: z
      .string()
      .regex(/^[A-Z_]+$/)
      .max(40)
      .optional(),
    from: z.iso.date().optional(),
    to: z.iso.date().optional(),
  })
  .refine(({ from, to }) => !from || !to || from <= to);

export const dashboardRouter = Router();
dashboardRouter.get(
  "/activity",
  requireAuth,
  requireRole("ADMIN"),
  async (req, res) => {
    const filters = valid(
      activityFilters,
      req.query,
      "Invalid activity filters.",
    );
    res.json({ success: true, data: await listSystemActivity(filters) });
  },
);
dashboardRouter.get(
  "/notifications",
  requireAuth,
  requireRole("ADMIN", "TEACHER"),
  async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.json({
      success: true,
      data: await getDashboardNotifications(req.authUser!),
    });
  },
);
dashboardRouter.get(
  "/",
  requireAuth,
  requireRole("ADMIN", "TEACHER"),
  async (req, res) => {
    const { period } = valid(filters, req.query, "Invalid dashboard period.");
    res.setHeader("Cache-Control", "no-store");
    res.json({
      success: true,
      data: await getDashboard(req.authUser!, period),
    });
  },
);
