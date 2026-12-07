import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";

test("teacher sees rendered dashboard metrics and downloads the selected period", async ({
  page,
}) => {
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
            id: "teacher",
            fullName: "Test Teacher",
            email: "teacher@example.test",
            role: "TEACHER",
          },
        },
      },
    }),
  );
  let failFirst = true;
  await page.route(/\/api\/dashboard\?/, (route) => {
    if (failFirst) {
      return route.fulfill({
        status: 503,
        json: { success: false, error: { message: "Dashboard unavailable" } },
      });
    }
    const previous =
      new URL(route.request().url()).searchParams.get("period") === "last-week";
    return route.fulfill({
      json: {
        success: true,
        data: {
          students: 12,
          classes: 2,
          teachers: null,
          teacherProfile: {
            fullName: "Test Teacher",
            email: "teacher@example.test",
            employeeCode: "GV-012",
            subject: "Mathematics",
            isActive: true,
          },
          asOf: "2031-03-10T00:00:00Z",
          attendance: [
            {
              date: previous ? "2031-03-03" : "2031-03-10",
              present: previous ? 0 : 3,
              marked: previous ? 0 : 4,
            },
          ],
          upcoming: [
            {
              id: "s1",
              startsAt: "2031-03-11T01:00:00Z",
              endsAt: "2031-03-11T02:00:00Z",
              class: {
                name: "Assigned class",
                room: "Lab A",
                teacher: { user: { fullName: "Test Teacher" } },
              },
            },
          ],
          activity: [],
        },
      },
    });
  });
  await page.goto("/");
  await expect(page.getByRole("alert")).toContainText("Dashboard unavailable");
  failFirst = false;
  await page.getByRole("button", { name: "Retry", exact: true }).click();
  const metrics = page.getByRole("region", { name: "Dashboard KPIs" });
  await expect(metrics).toContainText("75.0%");
  await expect(metrics).toContainText("12");
  await expect(metrics).not.toContainText("Active teachers");
  await expect(
    page.getByRole("button", { name: "System activity", exact: true }),
  ).toHaveCount(0);
  const identity = page.getByRole("region", { name: "Teacher information" });
  await expect(identity).toContainText("GV-012");
  await expect(identity).toContainText("teacher@example.test");
  await expect(identity.getByText("Activated", { exact: true })).toBeVisible();
  await page.setViewportSize({ width: 1440, height: 900 });
  const fillsMetricsRow = await metrics.evaluate((grid) => {
    const lastCard = grid.lastElementChild?.getBoundingClientRect();
    return lastCard && Math.abs(lastCard.right - grid.getBoundingClientRect().right) < 2;
  });
  expect(fillsMetricsRow).toBe(true);
  await page.setViewportSize({ width: 390, height: 840 });
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
    .toBeLessThanOrEqual(390);
  for (const width of [1440, 809]) {
    await page.setViewportSize({ width, height: 900 });
    const period = await page
      .getByRole("combobox", { name: "Attendance period" })
      .locator("..")
      .boundingBox();
    const chart = await page
      .getByRole("list", { name: "Daily attendance rates" })
      .evaluate((list) => ({
        inset:
          list.querySelector("li")!.getBoundingClientRect().left -
          list.getBoundingClientRect().left,
      }));
    expect(period?.height).toBeLessThan(64);
    expect(chart.inset).toBeGreaterThanOrEqual(16);
  }
  await expect(page.getByText("Assigned class")).toBeVisible();
  await expect(page.getByText("Top performing classes")).toHaveCount(0);
  await page
    .getByRole("combobox", { name: "Attendance period" })
    .selectOption("last-week");
  await expect(
    page.getByText("No marked attendance for this week."),
  ).toBeVisible();
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Export KPIs CSV" }).click(),
  ]);
  expect(download.suggestedFilename()).toBe(
    "classflow-dashboard-2031-03-03.csv",
  );
  const csv = await readFile(await download.path(), "utf8");
  expect(csv).toContain("Active students,12");
  expect(csv).toContain("2031-03-03,0,0,");
  expect(csv).not.toContain("Active teachers");
});

test("admin sees attendance comparison and real notification read state", async ({
  page,
}) => {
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
            email: "admin@example.test",
            role: "ADMIN",
            language: "vi",
          },
        },
      },
    }),
  );
  await page.route("**/api/auth/registrations", (route) =>
    route.fulfill({
      json: { success: true, data: [] },
    }),
  );
  await page.route(/\/api\/dashboard\?/, (route) => {
    const week = (begin: number, present: number, marked: number) =>
      Array.from({ length: 7 }, (_, index) => ({
        date: `2031-03-${String(begin + index).padStart(2, "0")}`,
        present: index === 0 ? present : 0,
        marked: index === 0 ? marked : 0,
      }));
    return route.fulfill({
      json: {
        success: true,
        data: {
          students: 12,
          classes: 2,
          teachers: 3,
          asOf: "2031-03-10T00:00:00Z",
          attendance: week(10, 3, 4),
          comparisonAttendance: week(3, 1, 2),
          upcoming: [],
          activity: [
            {
              id: "system-new",
              kind: "STUDENT_CREATED",
              studentName: "Nguyễn An",
              actorName: "Test Admin",
              at: "2031-03-10T00:00:00Z",
              className: null,
            },
          ],
        },
      },
    });
  });
  await page.route("**/api/dashboard/notifications", (route) =>
    route.fulfill({
      json: {
        success: true,
        data: [
          {
            id: "pending",
            kind: "REGISTRATION",
            count: 2,
            at: "2031-03-10T00:00:00Z",
          },
          {
            id: "late",
            kind: "OVERDUE",
            className: "Toán 10A",
            at: "2031-03-10T00:00:00Z",
          },
        ],
      },
    }),
  );
  await page.goto("/");
  await expect(
    page.getByRole("img", { name: "Xu hướng điểm danh theo ngày" }),
  ).toBeVisible();
  await expect(page.locator(".activity-item")).toContainText(
    "Đã thêm học sinh Nguyễn An · Test Admin",
  );
  await expect(
    page.getByRole("region", { name: "Thông tin giáo viên" }),
  ).toHaveCount(0);
  await page.getByText("Xem số liệu từng ngày", { exact: true }).click();
  const trend = page.getByRole("table", { name: "Tỷ lệ điểm danh theo ngày" });
  await expect(trend).toContainText("75,0");
  await expect(trend).toContainText("50,0");
  await expect(trend.getByRole("row").nth(2)).not.toContainText("0,0");
  const bell = page.getByRole("button", { name: "Thông báo", exact: true });
  await bell.click();
  await expect(page.getByText("2 chưa đọc", { exact: true })).toBeVisible();
  await expect(page.getByText("2 đăng ký chờ duyệt")).toBeVisible();
  await expect(page.getByText("Buổi học chưa hoàn thành")).toBeVisible();
  await page.getByRole("button", { name: "Đánh dấu tất cả là đã đọc" }).click();
  await page.reload();
  await bell.click();
  await expect(page.getByText("0 chưa đọc", { exact: true })).toBeVisible();
  await expect(page.getByText("Toán 10A", { exact: false })).toBeVisible();
  await page.keyboard.press("Escape");
  await page.route("**/api/dashboard/activity?**", (route) =>
    route.fulfill({
      json: {
        success: true,
        data: {
          hasNext: false,
          items: [
            {
              id: "audit-123",
              action: "UPDATE",
              entityType: "Student",
              entityName: "Nguyễn An",
              actorName: "Test Admin",
              relatedName: null,
              occurredAt: "2031-03-10T00:00:00Z",
              changes: { fullName: { before: "Tên cũ", after: "Nguyễn An" } },
            },
          ],
        },
      },
    }),
  );
  await page.getByRole("button", { name: "Xem nhật ký hệ thống" }).click();
  await expect(
    page.getByRole("heading", { name: "Nhật ký hệ thống" }),
  ).toBeVisible();
  await page.getByText("Xem thay đổi", { exact: true }).click();
  await expect(page.getByText("Tên cũ → Nguyễn An")).toBeVisible();
  await page.getByLabel("Người thực hiện").fill("Test Admin");
  const auditRequest = page.waitForRequest(
    (request) =>
      new URL(request.url()).pathname === "/api/dashboard/activity" &&
      new URL(request.url()).searchParams.get("actor") === "Test Admin",
  );
  await page.getByRole("button", { name: "Áp dụng bộ lọc" }).click();
  await auditRequest;
  await page.setViewportSize({ width: 390, height: 840 });
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
    .toBeLessThanOrEqual(390);
});
