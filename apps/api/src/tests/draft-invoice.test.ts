import assert from "node:assert/strict";
import { test } from "node:test";

import { Prisma } from "../../generated/prisma/client.js";
import { draftDiscountAmount } from "../services/draft-invoice.js";

test("draft percentage uses exact decimal multiplication and rounds half-up", () => {
  assert.equal(
    draftDiscountAmount(1n, "PERCENTAGE", new Prisma.Decimal("49.9999")),
    0n,
  );
  assert.equal(
    draftDiscountAmount(1n, "PERCENTAGE", new Prisma.Decimal("50")),
    1n,
  );
  assert.equal(
    draftDiscountAmount(
      9_007_199_254_740_993n,
      "PERCENTAGE",
      new Prisma.Decimal("50"),
    ),
    4_503_599_627_370_497n,
  );
});

test("draft discount caps exact fixed VND at the subtotal, including zero", () => {
  assert.equal(
    draftDiscountAmount(0n, "FIXED_AMOUNT", new Prisma.Decimal("10")),
    0n,
  );
  assert.equal(
    draftDiscountAmount(7n, "FIXED_AMOUNT", new Prisma.Decimal("10")),
    7n,
  );
  assert.equal(
    draftDiscountAmount(12n, "FIXED_AMOUNT", new Prisma.Decimal("10")),
    10n,
  );
});
