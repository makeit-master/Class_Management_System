import { Router } from "express";

import { getPrisma } from "../lib/prisma.js";

export const healthRouter = Router();

healthRouter.get("/", (_req, res) => {
  res
    .status(200)
    .json({ status: "ok", message: "Class Management System API is running" });
});

healthRouter.get("/ready", async (_req, res) => {
  res.set("Cache-Control", "no-store");
  try {
    await getPrisma().$queryRaw`SELECT 1 FROM "EvaluationEntry" LIMIT 1`;
    res.json({ status: "ready" });
  } catch {
    res.status(503).json({ status: "unavailable" });
  }
});
