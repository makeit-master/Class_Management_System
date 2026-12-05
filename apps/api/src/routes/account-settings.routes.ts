import { compare, hash } from "bcryptjs";
import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import { getPrisma } from "../lib/prisma.js";
import { requireAuth } from "../middleware/require-auth.js";
import { HttpError } from "../utils/http-error.js";
import { profileSchema } from "../auth/registration-validation.js";

export const accountSettingsRouter = Router();

const settingsSchema = profileSchema
  .pick({ fullName: true })
  .partial()
  .extend({
    language: z.enum(["en", "vi"]).optional(),
    theme: z.enum(["dark", "light"]).optional(),
  })
  .strict()
  .refine((settings) => Object.keys(settings).length > 0);

const passwordSchema = z
  .object({
    currentPassword: z.string().min(1).max(1024),
    newPassword: z
      .string()
      .min(12)
      .refine((password) => Buffer.byteLength(password) <= 72),
  })
  .strict()
  .refine(
    ({ currentPassword, newPassword }) => currentPassword !== newPassword,
  );

const passwordLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  keyGenerator: (req) => req.authUser!.id,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  handler: (_req, _res, next) =>
    next(new HttpError(429, "Too many password change attempts")),
});

accountSettingsRouter.patch("/me", requireAuth, async (req, res) => {
  const parsed = settingsSchema.safeParse(req.body);
  if (!parsed.success) throw new HttpError(400, "Invalid account settings");

  const { id, teacherId } = req.authUser!;
  const user = await getPrisma().user.update({
    where: { id, isActive: true, registrationStatus: "APPROVED" },
    data: parsed.data,
    select: {
      id: true,
      fullName: true,
      email: true,
      role: true,
      language: true,
      theme: true,
    },
  });
  res.setHeader("Cache-Control", "no-store");
  res.json({ success: true, data: { user: { ...user, teacherId } } });
});

accountSettingsRouter.post(
  "/me/password",
  requireAuth,
  passwordLimiter,
  async (req, res) => {
    const parsed = passwordSchema.safeParse(req.body);
    if (!parsed.success) throw new HttpError(400, "Invalid new password");

    const db = getPrisma();
    const { id } = req.authUser!;
    const account = await db.user.findUnique({
      where: { id },
      select: { passwordHash: true, authVersion: true },
    });
    if (!account?.passwordHash)
      throw new HttpError(
        409,
        "Password changes are unavailable for this account",
      );
    if (!(await compare(parsed.data.currentPassword, account.passwordHash))) {
      throw new HttpError(403, "Current password is incorrect");
    }
    if (await compare(parsed.data.newPassword, account.passwordHash)) {
      throw new HttpError(400, "Invalid new password");
    }
    const passwordHash = await hash(parsed.data.newPassword, 12);
    const updated = await db.user.updateMany({
      where: {
        id,
        passwordHash: account.passwordHash,
        authVersion: account.authVersion,
        isActive: true,
        registrationStatus: "APPROVED",
      },
      data: { passwordHash, authVersion: { increment: 1 } },
    });
    if (!updated.count)
      throw new HttpError(409, "Account changed. Sign in again.");
    res.setHeader("Cache-Control", "no-store");
    res.status(204).end();
  },
);
