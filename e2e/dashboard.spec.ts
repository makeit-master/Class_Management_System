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
