import { expect, test } from "@playwright/test";

test("student directory stays compact and creation sends the full profile", async ({
  page,
}) => {
  const profile = {
    studentCode: "STU0088",
    fullName: "Sample Student",
    email: "student@example.invalid",
    phone: "0900000088",
    dateOfBirth: "2012-06-15",
    gender: "FEMALE",
    parentName: "Sample Guardian",
    parentPhone: "0900000099",
    address: "Sample address",
    notes: "Sample notes",
  };
  let created = false;
  await page.addInitScript(() => {
    const payload = btoa(
      JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 3600 }),
    );
    sessionStorage.setItem("classflow_access_token", `test.${payload}.test`);
  });
  await page.route("**/api/**", (route) =>
    route.fulfill({ status: 501, json: { success: false } }),
  );
  await page.route("**/api/auth/me", (route) =>
    route.fulfill({
      json: {
        success: true,
        data: {
          user: {
            id: "admin",
            fullName: "Test Admin",
            role: "ADMIN",
            email: "admin@example.invalid",
          },
        },
      },
    }),
  );
  const student = {
    ...profile,
    id: "student-88",
    archivedAt: null,
    createdAt: "2026-12-06T00:00:00.000Z",
    updatedAt: "2026-12-06T00:00:00.000Z",
    _count: { enrollments: 0 },
  };
  await page.route(/\/api\/students(?:\?|$)/, (route) => {
    if (route.request().method() === "POST") {
      expect(route.request().postDataJSON()).toEqual(profile);
      created = true;
      return route.fulfill({
        status: 201,
        json: { success: true, data: student },
      });
    }
    return route.fulfill({
      json: {
        success: true,
        data: {
          items: created ? [student] : [],
          pagination: {
            page: 1,
            total: Number(created),
            limit: 20,
            totalPages: 1,
          },
        },
      },
    });
  });

  await page.goto("/");
  await page.getByRole("button", { name: "Students", exact: true }).click();
  await page.getByRole("button", { name: "Add Student", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Student Code").fill(profile.studentCode);
  await dialog.getByLabel("Full Name").fill(profile.fullName);
  await dialog
    .getByRole("button", { name: "Add Student", exact: true })
    .click();
  await expect(dialog).toBeVisible();
  expect(created).toBe(false);
  await dialog.getByLabel("Email", { exact: true }).fill(profile.email);
  await dialog.getByLabel("Phone", { exact: true }).fill(profile.phone);
  await dialog.getByLabel("Date of Birth").fill(profile.dateOfBirth);
  await dialog.getByLabel("Gender").selectOption(profile.gender);
  await dialog.getByLabel("Parent / Guardian Name").fill(profile.parentName);
  await dialog.getByLabel("Parent / Guardian Phone").fill(profile.parentPhone);
  await dialog.getByLabel("Address").fill(profile.address);
  await dialog.getByLabel("Notes").fill(profile.notes);
  await dialog
    .getByRole("button", { name: "Add Student", exact: true })
    .click();
  await expect(dialog).toBeHidden();

  const row = page.getByRole("row").filter({ hasText: profile.fullName });
  await expect(row).toContainText(profile.studentCode);
  await expect(row).toContainText(profile.email);
  await expect(row).not.toContainText(profile.parentPhone);
  await expect(
    row.getByRole("button", { name: "View profile of Sample Student" }),
  ).toBeVisible();
});
