import { Router } from "express";
import { z } from "zod";

import { Prisma } from "../../generated/prisma/client.js";
import { requireAuth, requireRole } from "../middleware/require-auth.js";
import {
  createDiscountCode,
  getDiscountCode,
  listDiscountCodes,
  updateDiscountCode,
} from "../services/discount-code.js";
import { valid } from "../utils/grade-class-scope.js";
import { HttpError } from "../utils/http-error.js";

const validity = z.iso
  .datetime({ offset: true })
  .refine((value) => !/\.\d{4}/.test(value))
  .transform((value) => new Date(value));
const limit = z
  .number()
  .int()
  .positive()
  .max(2_147_483_647)
  .nullable()
  .optional();
const idSchema = z.uuid();

const createSchema = z.strictObject({
  code: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9_-]+$/)
    .toUpperCase(),
  name: z.string().trim().min(1),
  description: z.string().nullable().optional(),
  type: z.enum(["PERCENTAGE", "FIXED_AMOUNT"]),
  value: z.string().regex(/^\d{1,20}(?:\.\d{1,4})?$/),
  validFrom: validity.nullable().optional(),
  validUntil: validity.nullable().optional(),
  globalUsageLimit: limit,
  perStudentUsageLimit: limit,
  isActive: z.boolean().optional(),
});
const patchSchema = createSchema
  .partial()
  .refine((patch) => Object.keys(patch).length > 0);

function mapWriteError(error: unknown): never {
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    if (error.code === "P2002")
      throw new HttpError(409, "Discount code already exists");
    if (error.code === "P2034")
      throw new HttpError(
        409,
        "Discount code changed concurrently. Please retry.",
      );
  }
  throw error;
}

export const discountCodeRouter = Router();
discountCodeRouter.use(requireAuth, requireRole("ADMIN"));

discountCodeRouter.get("/", async (_req, res) => {
  res.json({ success: true, data: await listDiscountCodes() });
});

discountCodeRouter.get("/:id", async (req, res) => {
  const id = valid(idSchema, req.params.id, "Invalid discount code ID");
  res.json({ success: true, data: await getDiscountCode(id) });
});

discountCodeRouter.post("/", async (req, res) => {
  const body = valid(createSchema, req.body, "Invalid discount code payload");
  try {
    const data = await createDiscountCode(body, req.authUser!.id);
    res.status(201).json({ success: true, data });
  } catch (error) {
    mapWriteError(error);
  }
});

discountCodeRouter.patch("/:id", async (req, res) => {
  const id = valid(idSchema, req.params.id, "Invalid discount code ID");
  const body = valid(patchSchema, req.body, "Invalid discount code patch");
  try {
    const data = await updateDiscountCode(id, body, req.authUser!.id);
    res.json({ success: true, data });
  } catch (error) {
    mapWriteError(error);
  }
});
