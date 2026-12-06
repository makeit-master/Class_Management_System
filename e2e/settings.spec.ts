import { expect, test } from "@playwright/test";

for (const role of ["ADMIN", "TEACHER"] as const) {
  test(`${role} saves account settings and can change their own password`, async ({
    page,
  }) => {
    let user = {
      id: "self",
      fullName: "Test User",
      email: "test@example.invalid",
      role,
      language: "en",
      theme: "dark",
    };
    let passwordAttempts = 0;
    await page.addInitScript(() => {
      if (location.pathname !== "/") return;
      const payload = btoa(
        JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 3600 }),
      );
      sessionStorage.setItem("classflow_access_token", `test.${payload}.test`);
    });
    await page.route("**/api/**", (route) =>
      route.fulfill({ status: 501, json: { success: false } }),
    );
    await page.route("**/api/auth/me", (route) => {
      if (route.request().method() === "PATCH") {
        const update = route.request().postDataJSON();
        expect(
          Object.keys(update).every((key) =>
            ["fullName", "language", "theme"].includes(key),
          ),
        ).toBe(true);
        user = { ...user, ...update };
      }
      return route.fulfill({ json: { success: true, data: { user } } });
    });
    await page.route("**/api/auth/me/password", (route) => {
      passwordAttempts++;
      return passwordAttempts === 1
        ? route.fulfill({ status: 403, json: { success: false } })
        : route.fulfill({ status: 204 });
    });

    await page.goto("/");
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    await expect(page.getByLabel("Email address")).toHaveAttribute(
      "readonly",
      "",
    );
    await page.getByLabel("Full name").fill("Tên mới");
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(page.getByRole("status")).toHaveText("Changes saved.");
    await page.getByRole("button", { name: "Appearance" }).click();
    await expect(page.locator(".app-container")).toHaveAttribute(
      "data-palette",
      "matcha",
    );
    await page.getByRole("button", { name: "Sky Mist" }).click();
    await expect(page.locator(".app-container")).toHaveAttribute(
      "data-palette",
      "mist",
    );
    await page.getByLabel("Language").selectOption("vi");
    await page.getByLabel("Theme").selectOption("light");
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(page.getByRole("heading", { name: "Cài đặt" })).toBeVisible();
    await expect(page.locator(".app-container")).toHaveClass(/light-theme/);
    await page.reload();
    await expect(page.locator(".app-container")).toHaveAttribute(
      "data-palette",
      "mist",
    );
    await expect(page.locator("html")).toHaveAttribute("lang", "vi");
    await expect(page.locator(".app-container")).toHaveClass(/light-theme/);
    await page.getByRole("button", { name: "Cài đặt", exact: true }).click();
    await expect(page.getByLabel("Họ và tên")).toHaveValue("Tên mới");
    await page.setViewportSize({ width: 390, height: 844 });
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
      .toBeLessThanOrEqual(390);
    await page.getByRole("button", { name: "Bảo mật" }).click();
    await page.getByLabel("Mật khẩu hiện tại").fill("Test-current-password");
    await page
      .getByLabel("Mật khẩu mới", { exact: true })
      .fill("Test-new-password");
    await page
      .getByLabel("Xác nhận mật khẩu mới")
      .fill("Test-mismatch-password");
    await page.getByRole("button", { name: "Đổi mật khẩu" }).click();
    await expect(page.getByRole("alert")).toHaveText(
      "Mật khẩu xác nhận không khớp.",
    );
    expect(passwordAttempts).toBe(0);
    await page.getByLabel("Xác nhận mật khẩu mới").fill("Test-new-password");
    await page.getByRole("button", { name: "Đổi mật khẩu" }).click();
    await expect(page.getByRole("alert")).toHaveText(
      "Mật khẩu hiện tại không đúng.",
    );
    await page.getByRole("button", { name: "Đổi mật khẩu" }).click();
    await expect(page.getByRole("status")).toHaveText(
      "Đã đổi mật khẩu. Hãy đăng nhập bằng mật khẩu mới.",
    );
    await expect(page).toHaveURL(/\/login$/);
  });
}
