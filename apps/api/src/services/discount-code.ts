import { Prisma } from "../../generated/prisma/client.js";
import type { DiscountType } from "../../generated/prisma/enums.js";
import { getPrisma } from "../lib/prisma.js";
import { HttpError } from "../utils/http-error.js";

type DiscountCodeInput = {
  code: string;
  name: string;
  description?: string | null;
  type: DiscountType;
  value: string;
  validFrom?: Date | null;
  validUntil?: Date | null;
  globalUsageLimit?: number | null;
  perStudentUsageLimit?: number | null;
  isActive?: boolean;
};

function validateTerms(
  type: DiscountType,
  value: string | Prisma.Decimal,
  validFrom: Date | null | undefined,
  validUntil: Date | null | undefined,
) {
  const amount = new Prisma.Decimal(value);
  if (
    !amount.gt(0) ||
    (type === "PERCENTAGE" && amount.gt(100)) ||
    (type === "FIXED_AMOUNT" &&
      (!amount.isInteger() || amount.gt("9223372036854775807")))
  ) {
    throw new HttpError(400, "Invalid discount value for its type");
  }
  if (validFrom && validUntil && validFrom >= validUntil) {
    throw new HttpError(400, "validUntil must be later than validFrom");
  }
}

export async function lockDiscountCode(
  tx: Prisma.TransactionClient,
  id: string,
) {
  const [row] = await tx.$queryRaw<{ id: string }[]>`
    SELECT "id" FROM "DiscountCode" WHERE "id" = ${id}::uuid FOR UPDATE
  `;
  if (!row) throw new HttpError(404, "Discount code not found");
}

export function listDiscountCodes() {
  return getPrisma().discountCode.findMany({ orderBy: { code: "asc" } });
}

export async function getDiscountCode(id: string) {
  const code = await getPrisma().discountCode.findUnique({ where: { id } });
  if (!code) throw new HttpError(404, "Discount code not found");
  return code;
}

export function createDiscountCode(input: DiscountCodeInput, actorId: string) {
  validateTerms(input.type, input.value, input.validFrom, input.validUntil);
  return getPrisma().discountCode.create({
    data: { ...input, createdById: actorId, updatedById: actorId },
  });
}

export function updateDiscountCode(
  id: string,
  patch: Partial<DiscountCodeInput>,
  actorId: string,
) {
  return getPrisma().$transaction(
    async (tx) => {
      await lockDiscountCode(tx, id);
      const current = await tx.discountCode.findUniqueOrThrow({
        where: { id },
      });
      const next = { ...current, ...patch };
      validateTerms(next.type, next.value, next.validFrom, next.validUntil);

      const applied = { discountCodeId: id, status: "APPLIED" } as const;
      const globalLimit = patch.globalUsageLimit;
      const studentLimit = patch.perStudentUsageLimit;
      const reducingGlobal =
        globalLimit != null &&
        (current.globalUsageLimit === null ||
          globalLimit < current.globalUsageLimit);
      const reducingPerStudent =
        studentLimit != null &&
        (current.perStudentUsageLimit === null ||
          studentLimit < current.perStudentUsageLimit);

      if (
        reducingGlobal &&
        (await tx.discountRedemption.count({ where: applied })) > globalLimit
      ) {
        throw new HttpError(
          409,
          "Global usage limit cannot be lower than applied usage",
        );
      }
      if (reducingPerStudent) {
        const [exceeded] = await tx.discountRedemption.groupBy({
          by: ["studentId"],
          where: applied,
          having: { id: { _count: { gt: studentLimit } } },
        });
        if (exceeded) {
          throw new HttpError(
            409,
            "Per-student usage limit cannot be lower than applied usage",
          );
        }
      }

      return tx.discountCode.update({
        where: { id },
        data: { ...patch, updatedById: actorId },
      });
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted },
  );
}

// The caller must keep this transaction open through any redemption write.
// READ COMMITTED gives quota queries a fresh snapshot after the row lock.
export async function getEligibleDiscountSnapshot(
  tx: Prisma.TransactionClient,
  id: string,
  studentId: string,
  clock: Date | (() => Date),
) {
  await lockDiscountCode(tx, id);
  const at = typeof clock === "function" ? clock() : clock;
  const code = await tx.discountCode.findUniqueOrThrow({ where: { id } });
  if (
    !code.isActive ||
    (code.validFrom && at < code.validFrom) ||
    (code.validUntil && at >= code.validUntil)
  ) {
    throw new HttpError(
      409,
      "Discount code is inactive or outside its validity window",
    );
  }

  const applied = { discountCodeId: id, status: "APPLIED" } as const;
  if (
    code.globalUsageLimit !== null &&
    (await tx.discountRedemption.count({ where: applied })) >=
      code.globalUsageLimit
  ) {
    throw new HttpError(
      409,
      "Discount code has reached its global usage limit",
    );
  }
  if (
    code.perStudentUsageLimit !== null &&
    (await tx.discountRedemption.count({ where: { ...applied, studentId } })) >=
      code.perStudentUsageLimit
  ) {
    throw new HttpError(
      409,
      "Discount code has reached its per-student usage limit",
    );
  }

  return {
    discountCodeId: code.id,
    codeSnapshot: code.code,
    typeSnapshot: code.type,
    valueSnapshot: code.value,
  };
}
