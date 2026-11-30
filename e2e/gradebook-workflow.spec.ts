import { expect, test, type Page } from "@playwright/test";

async function openGradebook(page: Page, role: "ADMIN" | "TEACHER") {
  const assessments = [{ id: "quiz", title: "Quiz", maxScore: "10.25" }];
  const saved: { enrollmentId: string; assessmentId: string; score: number }[] =
    [];
  let failNextSave = true;
  await page.addInitScript(() => {
    const payload = btoa(
      JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 3600 }),
    );
    sessionStorage.setItem("classflow_access_token", `test.${payload}.test`);
  });
  await page.route("**/api/**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const method = request.method();
    const ok = (data: unknown, status = 200) =>
      route.fulfill({ status, json: { success: true, data } });
    const fail = (status: number, message: string) =>
      route.fulfill({ status, json: { success: false, error: { message } } });

    if (path === "/api/auth/me") {
      return ok({
        user: {
          id: "user",
          fullName: "Test User",
          email: "test@example.com",
          role,
        },
      });
    }
    if (path === "/api/auth/registrations") return ok([]);
    if (path === "/api/classes") {
      return ok({
        items: [
          { id: "class-a", name: "Mathematics" },
          { id: "class-b", name: "History" },
        ],
        pagination: { totalPages: 1 },
      });
    }
    if (path === "/api/classes/class-b/gradebook") {
      return ok({ assessments: [], enrollments: [] });
    }
    if (path === "/api/classes/class-a/gradebook") {
      return ok({
        assessments,
        enrollments: [
          {
            id: "active",
            status: "ACTIVE",
            student: { fullName: "Linh", studentCode: "ST1", archivedAt: null },
            grades: saved.map(({ assessmentId, score }) => ({
              assessmentId,
              score: String(score),
            })),
          },
          {
            id: "dropped",
            status: "DROPPED",
            student: { fullName: "An", studentCode: "ST2", archivedAt: null },
            grades: [{ assessmentId: "quiz", score: "8" }],
          },
        ],
      });
    }
    if (path === "/api/classes/class-a/gradebook/grades" && method === "PUT") {
      if (failNextSave) {
        failNextSave = false;
        return fail(409, "Please try saving again");
      }
      saved.push(...request.postDataJSON().edits);
      return ok(
        saved.map((grade) => ({ ...grade, score: String(grade.score) })),
      );
    }
    if (path === "/api/classes/class-a/assessments" && method === "POST") {
      const { title, maxScore } = request.postDataJSON();
      const column = { id: "custom", title, maxScore: String(maxScore) };
      assessments.push(column);
      return ok(column, 201);
    }
    if (
      path === "/api/classes/class-a/assessments/custom" &&
      method === "PATCH"
    ) {
      const { title, maxScore } = request.postDataJSON();
      assessments[1] = {
        ...assessments[1],
        ...(title !== undefined && { title }),
        ...(maxScore !== undefined && { maxScore: String(maxScore) }),
      };
      return ok(assessments[1]);
    }
    if (
      path === "/api/classes/class-a/assessments/custom" &&
      method === "DELETE"
    ) {
      assessments.pop();
      return ok(null);
    }
    if (
      path === "/api/classes/class-a/assessments/quiz" &&
      method === "DELETE"
    ) {
      return fail(409, "Assessment has existing grades");
    }
    return fail(404, `Unexpected request ${method} ${path}`);
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Grades", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Gradebook" })).toBeVisible();
  return saved;
}

test("assigned teacher saves zero distinctly from ungraded, retries, and sees dropped history", async ({
  page,
}) => {
  const saved = await openGradebook(page, "TEACHER");
  const score = page.getByRole("textbox", { name: "Linh (ST1) — Quiz" });
  await expect(score).toHaveValue("");
  const inactive = page.getByRole("row").filter({ hasText: "Inactive" });
  await expect(inactive).toContainText("8");
  await expect(inactive.getByRole("textbox")).toHaveCount(0);
  await score.fill("10.26");
  await expect(
    page.getByRole("button", { name: "Save grades (1)" }),
  ).toBeDisabled();
  await score.fill("0");
  page.once("dialog", (dialog) => dialog.dismiss());
  await page.getByRole("button", { name: "Dashboard", exact: true }).click();
  await expect(score).toHaveValue("0");
  await page.getByRole("button", { name: "Save grades (1)" }).click();
  await expect(page.getByRole("alert")).toHaveText("Please try saving again");
  await expect(score).toHaveValue("0");
  await page.getByRole("button", { name: "Save grades (1)" }).click();
  await expect(
    page.getByRole("status").filter({ hasText: "Grades saved." }),
  ).toBeVisible();
  expect(saved).toEqual([
    { enrollmentId: "active", assessmentId: "quiz", score: 0 },
  ]);
  await page.getByLabel("Class", { exact: true }).selectOption("class-b");
  await expect(
    page.getByText("No students are enrolled in this class."),
  ).toBeVisible();
  await page.getByLabel("Class", { exact: true }).selectOption("class-a");
  await expect(score).toHaveValue("0");
});

test("admin creates, renames and deletes an unused column while scored columns are protected", async ({
  page,
}) => {
  await openGradebook(page, "ADMIN");
  await page.getByRole("button", { name: "Add assessment" }).click();
  await page.getByLabel("Assessment title").fill("Project");
  await page.getByLabel("Maximum score").fill("25.5");
  await page.getByRole("button", { name: "Save assessment" }).click();
  await page.getByRole("button", { name: "Edit assessment Project" }).click();
  await page.getByLabel("Assessment title").fill("Final project");
  await page.getByRole("button", { name: "Save assessment" }).click();
  await page
    .getByRole("button", { name: "Edit assessment Final project" })
    .click();
  page.once("dialog", (dialog) => dialog.accept());
  await page.getByRole("button", { name: "Delete assessment" }).click();
  await expect(
    page.getByRole("button", { name: "Edit assessment Final project" }),
  ).toHaveCount(0);
  await page.getByRole("button", { name: "Edit assessment Quiz" }).click();
  page.once("dialog", (dialog) => dialog.accept());
  await page.getByRole("button", { name: "Delete assessment" }).click();
  await expect(page.getByRole("alert")).toHaveText(
    "Assessment has existing grades",
  );
  await expect(
    page.getByRole("button", { name: "Edit assessment Quiz" }),
  ).toBeVisible();
});
