import { Router } from "express";
import { z } from "zod";
import { requireAuth, requireRole } from "../middleware/require-auth.js";
import { getDashboard } from "../services/dashboard.js";
import { getDashboardNotifications } from "../services/dashboard-notifications.js";
import { valid } from "../utils/grade-class-scope.js";

const filters = z.strictObject({
  period: z.enum(["this-week", "last-week"]).default("this-week"),
});

export const dashboardRouter = Router();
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
