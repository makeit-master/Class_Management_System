import { expect, test, type Page } from "@playwright/test";

const student = {
  id: "student-1",
  fullName: "An Nguyen",
  studentCode: "ST001",
};
const classroom = { id: "class-1", name: "Algebra" };
const pagination = { page: 1, limit: 20, total: 1, totalPages: 1 };
const baseInvoice = {
  id: "invoice-1",
  invoiceNumber: "INV-001",
  billingMonth: "2026-11",
  studentNameSnapshot: student.fullName,
  studentCodeSnapshot: student.studentCode,
  status: "DRAFT",
  draftRevision: 2,
  draftSourceHash: "a".repeat(64),
  selectedDiscountId: null,
  replacesInvoiceId: null,
  voidReason: null,
  voidedAt: null,
  finalizedAt: null,
  subtotalVnd: "100000",
  discountAmountVnd: "0",
  totalVnd: "100000",
  missingRates: [],
  missingAttendance: [],
  items: [
    {
      id: "line-1",
      classId: classroom.id,
      classNameSnapshot: classroom.name,
      ratePerSessionVnd: "100000",
      attendedSessions: 1,
      freeTrialSessions: 0,
      billableSessions: 1,
      amountVnd: "100000",
      sessions: [],
    },
  ],
};

async function openTuition(page: Page, role: "ADMIN" | "TEACHER") {
  await page.addInitScript(() => {
    const payload = btoa(
      JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 3600 }),
    );
    sessionStorage.setItem("classflow_access_token", `test.${payload}.test`);
  });
  await page.route("**/api/auth/me", (route) =>
    route.fulfill({
      json: {
        success: true,
        data: {
          user: {
            id: "user",
            fullName: "Test User",
            email: "test@example.com",
            role,
          },
        },
      },
    }),
  );
  await page.goto("/");
  await page.getByRole("button", { name: "Tuition", exact: true }).click();
}

test.beforeEach(async ({ page }) => {
  await page.route("**/api/**", (route) =>
    route.fulfill({
      status: 501,
      json: { success: false, error: { code: "UNMOCKED" } },
    }),
  );
});

test("admin reviews, finalizes, voids and replaces an invoice", async ({
  page,
}) => {
  let invoice: Record<string, unknown> | null = null;
  await page.route(/\/api\/students\?/, (route) =>
    route.fulfill({
      json: {
        success: true,
        data: { items: [student], pagination },
      },
    }),
  );
  await page.route("**/api/discount-codes", (route) =>
    route.fulfill({ json: { success: true, data: [] } }),
  );
  await page.route(/\/api\/tuition-invoices(?:[/?]|$)/, async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (route.request().method() === "GET") {
      if (path.endsWith("/tuition-invoices")) {
        return route.fulfill({
          json: {
            success: true,
            data: { items: invoice ? [invoice] : [], totalPages: 1 },
          },
        });
      }
      return route.fulfill({
        json: {
          success: true,
          data: { ...invoice, missingAttendance: undefined },
        },
      });
    }
    const input = route.request().postDataJSON();
    if (path.endsWith("/tuition-invoices")) {
      expect(input).toMatchObject({
        studentId: student.id,
        billingMonth: "2026-11",
        selectedDiscountId: null,
      });
      invoice = { ...baseInvoice };
    } else if (path.endsWith("/recalculate")) {
      expect(input).toEqual({ selectedDiscountId: null });
      invoice = { ...invoice, draftRevision: 4 };
    } else if (path.endsWith("/finalize")) {
      expect(input).toEqual({ expectedRevision: 4 });
      invoice = {
        ...invoice,
        status: "FINALIZED",
        finalizedAt: "2026-12-04T08:00:00Z",
      };
    } else if (path.endsWith("/void")) {
      expect(input).toEqual({ reason: "Incorrect rate" });
      invoice = {
        ...invoice,
        status: "VOIDED",
        voidReason: input.reason,
        voidedAt: "2026-12-04T09:00:00Z",
      };
    } else if (path.endsWith("/replacement")) {
      expect(input).toEqual({ selectedDiscountId: null });
      invoice = {
        ...baseInvoice,
        id: "invoice-2",
        invoiceNumber: "INV-002",
        replacesInvoiceId: baseInvoice.id,
      };
    }
    return route.fulfill({ json: { success: true, data: invoice } });
  });

  await openTuition(page, "ADMIN");
  await page.getByLabel("Billing month").fill("2026-11");
  await page.getByText("Create a draft", { exact: true }).click();
  await page
    .getByRole("combobox", { name: "Student", exact: true })
    .selectOption(student.id);
  await page.getByRole("button", { name: "Create draft for 2026-11" }).click();
  const detail = page.getByRole("region", { name: "Invoice details" });
  await expect(detail.getByText("Algebra")).toBeVisible();
  await expect(
    detail.getByRole("button", { name: "Finalize invoice" }),
  ).toBeDisabled();
  await Promise.all([
    page.waitForResponse(
      (response) => response.url().endsWith("/recalculate") && response.ok(),
    ),
    detail.getByRole("button", { name: "Recalculate draft" }).click(),
  ]);
  await page
    .getByRole("region", { name: "Invoices for the selected month" })
    .getByRole("button", { name: /An Nguyen/ })
    .click();
  await expect(
    detail.getByText("Recalculate to refresh attendance warnings."),
  ).toBeVisible();
  await detail.getByLabel("I reviewed this draft and its charges.").check();
  await detail.getByRole("button", { name: "Finalize invoice" }).click();
  await expect(detail.getByText("Finalized", { exact: true })).toBeVisible();
  await detail.getByText("Void invoice", { exact: true }).click();
  await detail.getByLabel("Void reason").fill("Incorrect rate");
  await detail.getByRole("button", { name: "Confirm void" }).click();
  await expect(detail.getByText("Voided", { exact: true })).toBeVisible();
  await detail
    .getByRole("button", { name: "Create replacement draft" })
    .click();
  await expect(detail.getByText("Invoice INV-002")).toBeVisible();
  await expect(
    detail.getByRole("button", { name: "View previous invoice" }),
  ).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
    .toBeLessThanOrEqual(390);
});

test("admin can create and deactivate a discount code", async ({ page }) => {
  let code: Record<string, unknown> | null = null;
  await page.route(/\/api\/tuition-invoices\?/, (route) =>
    route.fulfill({
      json: {
        success: true,
        data: { items: [], totalPages: 0 },
      },
    }),
  );
  await page.route(/\/api\/discount-codes(?:\/|$)/, (route) => {
    if (route.request().method() === "GET") {
      return route.fulfill({
        json: { success: true, data: code ? [code] : [] },
      });
    }
    const input = route.request().postDataJSON();
    expect(input).toMatchObject({
      code: "DEC-25",
      value: "25",
      type: "PERCENTAGE",
      isActive: route.request().method() === "POST",
    });
    code = { id: "discount-1", ...input };
    return route.fulfill({ json: { success: true, data: code } });
  });
  await openTuition(page, "ADMIN");
  await page
    .getByRole("button", { name: "Discount codes", exact: true })
    .click();
  await page.getByRole("button", { name: "New discount code" }).click();
  await page.getByLabel("Code", { exact: true }).fill("DEC-25");
  await page.getByLabel("Name", { exact: true }).fill("December");
  await page.getByLabel("Value (%)").fill("25");
  await page.getByRole("button", { name: "Create discount code" }).click();
  await page.getByRole("button", { name: /DEC-25.*Active/ }).click();
  await page.getByLabel("Active", { exact: true }).uncheck();
  await page.getByRole("button", { name: "Save discount code" }).click();
  await expect(
    page.getByRole("button", { name: /DEC-25.*Inactive/ }),
  ).toBeVisible();
});

for (const role of ["ADMIN", "TEACHER"] as const) {
  test(`${role} free trial access matches the server role`, async ({
    page,
  }) => {
    let revoked = false;
    let assigned = false;
    const trial = {
      id: "trial-1",
      student,
      session: { startsAt: "2026-11-15T08:00:00Z" },
      reason: "Introductory lesson",
      isOverride: false,
      consumed: false,
      lockedByInvoice: false,
    };
    await page.route(/\/api\/classes\?/, (route) =>
      route.fulfill({
        json: { success: true, data: { items: [classroom], pagination } },
      }),
    );
    await page.route(/\/api\/tuition-invoices\?/, (route) =>
      route.fulfill({
        json: { success: true, data: { items: [], totalPages: 0 } },
      }),
    );
    await page.route("**/api/discount-codes", (route) =>
      route.fulfill({ json: { success: true, data: [] } }),
    );
    await page.route(/\/api\/enrollments\?/, (route) =>
      route.fulfill({
        json: {
          success: true,
          data: { items: [{ id: "enrollment-1", student }], pagination },
        },
      }),
    );
    await page.route(/\/api\/classes\/class-1\/sessions\?/, (route) =>
      route.fulfill({
        json: {
          success: true,
          data: {
            items: [
              {
                id: "session-1",
                startsAt: "2026-11-15T08:00:00Z",
                status: "SCHEDULED",
              },
            ],
            pagination,
          },
        },
      }),
    );
    await page.route("**/api/enrollments/enrollment-1/free-trials", (route) => {
      expect(route.request().postDataJSON()).toEqual({
        sessionId: "session-1",
        reason: "Second trial",
        isOverride: true,
      });
      assigned = true;
      return route.fulfill({ json: { success: true, data: trial } });
    });
    await page.route("**/api/classes/class-1/free-trials", (route) =>
      route.fulfill({
        json: {
          success: true,
          data: [
            {
              ...trial,
              revokedAt: revoked ? "2026-12-04T09:00:00Z" : null,
              revocationReason: revoked ? "Correction" : null,
            },
          ],
        },
      }),
    );
    await page.route("**/api/free-trials/trial-1/revoke", (route) => {
      expect(route.request().postDataJSON()).toEqual({
        revocationReason: "Correction",
      });
      revoked = true;
      return route.fulfill({ json: { success: true, data: trial } });
    });
    await openTuition(page, role);
    if (role === "ADMIN")
      await page
        .getByRole("button", { name: "Free trials", exact: true })
        .click();
    await page
      .getByRole("combobox", { name: "Class", exact: true })
      .selectOption(classroom.id);
    await expect(page.getByText(/Introductory lesson/)).toBeVisible();
    if (role === "TEACHER") {
      await expect(
        page.getByRole("button", { name: "Invoices", exact: true }),
      ).toHaveCount(0);
      await expect(
        page.getByRole("button", { name: "Discount codes", exact: true }),
      ).toHaveCount(0);
      await expect(
        page.getByText("Assign a free trial", { exact: true }),
      ).toHaveCount(0);
      await expect(page.getByText("Revoke trial", { exact: true })).toHaveCount(
        0,
      );
    } else {
      await page.getByText("Assign a free trial", { exact: true }).click();
      await page
        .getByRole("combobox", { name: "Enrolled student" })
        .selectOption("enrollment-1");
      await page
        .getByRole("combobox", { name: "Session", exact: true })
        .selectOption("session-1");
      await page.getByLabel("Trial reason").fill("Second trial");
      await page
        .getByRole("checkbox", {
          name: "Approve an exception to free trial rules",
        })
        .check();
      await page.getByRole("button", { name: "Assign free trial" }).click();
      await expect(page.getByText("Free trial assigned.")).toBeVisible();
      expect(assigned).toBe(true);
      await page.getByText("Revoke trial", { exact: true }).click();
      await page.getByLabel("Revocation reason").fill("Correction");
      await page.getByRole("button", { name: "Confirm revocation" }).click();
      await expect(page.getByText("Revoked", { exact: true })).toBeVisible();
    }
  });
}
for (const role of ["ADMIN", "TEACHER"] as const) {
  test(`${role} downloads scoped tuition exports`, async ({ page }) => {
    await page.route(/\/api\/tuition-invoices\?/, (route) =>
      route.fulfill({
        json: { success: true, data: { items: [], totalPages: 0 } },
      }),
    );
    await page.route("**/api/discount-codes", (route) =>
      route.fulfill({ json: { success: true, data: [] } }),
    );
    await page.route(/\/api\/classes\?/, (route) =>
      route.fulfill({
        json: { success: true, data: { items: [], pagination } },
      }),
    );
    await page.route(/\/api\/tuition-exports\/invoices\?/, (route) => {
      expect(route.request().headers().authorization).toMatch(/^Bearer /);
      const month = new URL(route.request().url()).searchParams.get(
        "billingMonth",
      );
      return route.fulfill({
        json: {
          success: true,
          data: {
            items:
              month === "2026-11"
                ? [
                    {
                      id: "invoice-1",
                      invoiceNumber: "INV-1",
                      studentCodeSnapshot: student.studentCode,
                      studentNameSnapshot: student.fullName,
                      totalVnd: "80000",
                    },
                  ]
                : [],
            totalPages: 1,
          },
        },
      });
    });
    await page.route(
      "**/api/tuition-exports/invoices/invoice-1/pdf",
      (route) => {
        expect(route.request().headers().authorization).toMatch(/^Bearer /);
        return route.fulfill({
          contentType: "application/pdf",
          body: "%PDF-1.4\n%%EOF",
        });
      },
    );
    await page.route(
      "**/api/tuition-exports/monthly.csv?billingMonth=2026-11",
      (route) => {
        expect(route.request().headers().authorization).toMatch(/^Bearer /);
        return route.fulfill({
          contentType: "text/csv; charset=utf-8",
          body: "Month,Amount VND\r\n2026-11,80000\r\n",
        });
      },
    );
    await openTuition(page, role);
    await page.getByRole("button", { name: "Exports", exact: true }).click();
    await page.getByLabel("Export month").fill("2026-11");
    const [pdf] = await Promise.all([
      page.waitForEvent("download"),
      page.getByRole("button", { name: /An Nguyen.*Download PDF/ }).click(),
    ]);
    expect(pdf.suggestedFilename()).toBe("classflow-invoice-invoice-1.pdf");
    const [csv] = await Promise.all([
      page.waitForEvent("download"),
      page.getByRole("button", { name: "Download monthly CSV" }).click(),
    ]);
    expect(csv.suggestedFilename()).toBe("classflow-tuition-2026-11.csv");
  });
}
test("teacher sees a download error if access changes after the export list loads", async ({
  page,
}) => {
  await page.route(/\/api\/classes\?/, (route) =>
    route.fulfill({
      json: { success: true, data: { items: [], pagination } },
    }),
  );
  await page.route(/\/api\/tuition-exports\/invoices\?/, (route) =>
    route.fulfill({
      json: {
        success: true,
        data: {
          items: [
            {
              id: "invoice-1",
              invoiceNumber: "INV-1",
              studentCodeSnapshot: student.studentCode,
              studentNameSnapshot: student.fullName,
              totalVnd: "80000",
            },
          ],
          totalPages: 1,
        },
      },
    }),
  );
  let attempts = 0;
  await page.route("**/api/tuition-exports/invoices/invoice-1/pdf", (route) => {
    attempts += 1;
    return route.fulfill({
      status: 404,
      json: {
        success: false,
        error: {
          code: "NOT_FOUND",
          message: "Finalized invoice not available.",
        },
      },
    });
  });
  const downloaded: string[] = [];
  page.on("download", (file) => downloaded.push(file.suggestedFilename()));
  await openTuition(page, "TEACHER");
  await page.getByRole("button", { name: "Exports", exact: true }).click();
  const pdf = page.getByRole("button", { name: /An Nguyen.*Download PDF/ });
  await pdf.click();
  await expect(page.getByRole("alert")).toHaveText(
    "Finalized invoice not available.",
  );
  await expect(pdf).toBeEnabled();
  expect(attempts).toBe(1);
  expect(downloaded).toEqual([]);
});
