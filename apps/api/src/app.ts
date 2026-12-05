import { teacherRouter } from "./routes/teacher.routes.js";
import express from "express";
import { env } from "./config/env.js";

import { dashboardRouter } from "./routes/dashboard.routes.js";
import { healthRouter } from "./routes/health.routes.js";
import { authRouter } from "./routes/auth.routes.js";
import { classRouter } from "./routes/class.routes.js";
import {
  assessmentRouter,
  gradebookRouter,
} from "./routes/assessment.routes.js";
import { evaluationRouter } from "./routes/evaluation.routes.js";
import { studentRouter } from "./routes/student.routes.js";
import { enrollmentRouter } from "./routes/enrollment.routes.js";
import { sessionRouter } from "./routes/session.routes.js";
import { monthlyAttendanceRouter } from "./routes/monthly-attendance.routes.js";
import { tuitionRouter } from "./routes/tuition.routes.js";
import { freeTrialRouter } from "./routes/free-trial.routes.js";
import { tuitionPaymentRouter } from "./routes/tuition-payment.routes.js";
import { tuitionExportRouter } from "./routes/tuition-export.routes.js";
import { discountCodeRouter } from "./routes/discount-code.routes.js";
import { draftInvoiceRouter } from "./routes/draft-invoice.routes.js";
import { calendarRouter } from "./routes/calendar.routes.js";
import { scheduleRouter } from "./routes/schedule.routes.js";
import { sessionGenerationRouter } from "./routes/session-generation.routes.js";

import { errorHandler, notFound } from "./middleware/error-handler.js";

export const app = express();

app.disable("x-powered-by");

if (env.trustProxyHops > 0) app.set("trust proxy", env.trustProxyHops);

app.use((req, res, next) => {
  res.set("X-Content-Type-Options", "nosniff");
  res.set("X-Frame-Options", "DENY");
  res.set("Referrer-Policy", "no-referrer");
  res.set("Cache-Control", "no-store");
  if (env.nodeEnv === "production") {
    const startedAt = performance.now();
    res.once("finish", () => {
      console.info(
        JSON.stringify({
          event: "http_request",
          method: req.method,
          status: res.statusCode,
          durationMs: Math.round(performance.now() - startedAt),
        }),
      );
    });
  }
  next();
});

app.use(express.json({ limit: "100kb" }));

app.use("/api/dashboard", dashboardRouter);
app.use("/api/health", healthRouter);
app.use("/api/auth", authRouter);
app.use("/api/classes/:classId/assessments", assessmentRouter);
app.use("/api/classes/:classId/gradebook", gradebookRouter);
app.use("/api/classes/:classId/evaluations", evaluationRouter);
app.use("/api/classes", classRouter);
app.use("/api/teachers", teacherRouter);
app.use("/api/students", studentRouter);
app.use("/api/enrollments", enrollmentRouter);
app.use("/api/discount-codes", discountCodeRouter);
app.use("/api/tuition-invoices", draftInvoiceRouter);
app.use("/api/tuition-payments", tuitionPaymentRouter);
app.use("/api/tuition-exports", tuitionExportRouter);
app.use("/api", sessionRouter);
app.use("/api", monthlyAttendanceRouter);
app.use("/api", tuitionRouter);
app.use("/api", freeTrialRouter);
app.use("/api", calendarRouter);
app.use("/api", sessionGenerationRouter);
app.use("/api", scheduleRouter);

app.use(notFound);
app.use(errorHandler);
