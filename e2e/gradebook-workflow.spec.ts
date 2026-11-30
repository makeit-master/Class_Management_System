import { expect, test, type Page } from "@playwright/test";

import type {
  EntryDraft,
  EvaluationEntry,
} from "../apps/web/src/features/grades/evaluation.api";

async function openGradebook(page: Page, role: "ADMIN" | "TEACHER") {
  const assessments: {
    id: string;
    title: string;
    maxScore: string;
    weight: string | null;
  }[] = [{ id: "quiz", title: "Quiz", maxScore: "10.25", weight: null }];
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
      return ok({ assessments: [], enrollments: [], weightMode: "equal" });
    }
    if (path === "/api/classes/class-a/gradebook") {
      const weighted = assessments.filter(
        ({ weight }) => weight !== null,
      ).length;
      const weightMode =
        weighted === 0
          ? "equal"
          : weighted === assessments.length
            ? "weighted"
            : "incomplete";
      return ok({
        assessments,
        weightMode,
        enrollments: [
          {
            id: "active",
            status: "ACTIVE",
            student: { fullName: "Linh", studentCode: "ST1", archivedAt: null },
            average: saved.length ? "0.00" : null,
            grades: saved.map(({ assessmentId, score }) => ({
              assessmentId,
              score: String(score),
            })),
          },
          {
            id: "dropped",
            status: "DROPPED",
            student: { fullName: "An", studentCode: "ST2", archivedAt: null },
            average: weightMode === "incomplete" ? null : "7.80",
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
      const { title, maxScore, weight } = request.postDataJSON();
      const column = {
        id: "custom",
        title,
        maxScore: String(maxScore),
        weight: weight == null ? null : String(weight),
      };
      assessments.push(column);
      return ok(column, 201);
    }
    if (
      path.startsWith("/api/classes/class-a/assessments/") &&
      method === "PATCH"
    ) {
      const index = assessments.findIndex(({ id }) => path.endsWith(`/${id}`));
      if (index === -1) return fail(404, "Assessment not found");
      const { title, maxScore, weight } = request.postDataJSON();
      assessments[index] = {
        ...assessments[index],
        ...(title !== undefined && { title }),
        ...(maxScore !== undefined && { maxScore: String(maxScore) }),
        ...(weight !== undefined && {
          weight: weight === null ? null : String(weight),
        }),
      };
      return ok(assessments[index]);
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
  const average = page
    .getByRole("row", { name: /Linh/ })
    .getByRole("cell")
    .last();
  await expect(inactive).toContainText("8");
  await expect(inactive).toContainText("7.80");
  await expect(inactive.getByRole("textbox")).toHaveCount(0);
  await score.fill("10.26");
  await expect(
    page.getByRole("button", { name: "Save grades (1)" }),
  ).toBeDisabled();
  await score.fill("0");
  await expect(average).toHaveText("—0/1 graded");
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
  await expect(average).toHaveText("0.001/1 graded");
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
  await page.getByLabel("Relative weight (optional)").fill("30");
  await page.getByRole("button", { name: "Save assessment" }).click();
  await expect(page.getByRole("alert")).toContainText(
    "Weight configuration is incomplete",
  );
  const inactive = page.getByRole("row").filter({ hasText: "Inactive" });
  await expect(inactive.getByRole("cell").last()).toHaveText("—1/2 graded");
  await page.getByRole("button", { name: "Edit assessment Quiz" }).click();
  await page.getByLabel("Relative weight (optional)").fill("20");
  await page.getByRole("button", { name: "Save assessment" }).click();
  await expect(inactive.getByRole("cell").last()).toContainText("7.80");
  await expect(inactive).toContainText("Provisional · 1/2 graded");
  await page.getByRole("button", { name: "Edit assessment Project" }).click();
  await expect(page.getByLabel("Relative weight (optional)")).toHaveValue("30");
  await page.getByLabel("Relative weight (optional)").fill("");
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

test("keeps legacy bonus history read-only and supports evaluations and audited reversal", async ({
  page,
}) => {
  await openGradebook(page, "TEACHER");
  const startedAt = "2026-11-01T09:00:00Z";
  const sessionStartsAt = "2026-11-30T09:00:00Z";
  const legacyBonus: EvaluationEntry = {
    id: "legacy-bonus",
    kind: "BONUS",
    text: "Helped a classmate",
    points: "0.25",
    actorId: "teacher",
    actorName: "Test Teacher",
    createdAt: sessionStartsAt,
    sessionId: null,
    sessionStartsAt: null,
    periodId: null,
    periodStartedAt: null,
    periodEndedAt: null,
    reversesId: null,
  };
  const reversedBonus = { ...legacyBonus, id: "reversed-bonus", points: "0.5" };
  const legacyReversal: EvaluationEntry = {
    ...legacyBonus,
    id: "legacy-reversal",
    kind: "REVERSAL",
    points: null,
    text: "Duplicate award",
    reversesId: reversedBonus.id,
  };
  const entries = [legacyReversal, reversedBonus, legacyBonus];
  const sessionWriteIds: string[] = [];
  await page.route("**/api/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    const ok = (data: unknown) =>
      route.fulfill({ json: { success: true, data } });
    if (path === "/api/enrollments") {
      const dropped = url.searchParams.get("status") === "DROPPED";
      return ok({
        items: [
          {
            id: dropped ? "dropped" : "active",
            status: dropped ? "DROPPED" : "ACTIVE",
            student: {
              fullName: dropped ? "An" : "Linh",
              studentCode: dropped ? "ST2" : "ST1",
              archivedAt: null,
            },
          },
        ],
        pagination: { totalPages: 1 },
      });
    }
    if (path === "/api/classes/class-a/sessions") {
      expect(url.searchParams.get("status")).toBe("COMPLETED");
      return ok({
        items: [
          { id: "eligible", startsAt: sessionStartsAt },
          { id: "before-enrollment", startsAt: "2026-10-01T09:00:00Z" },
        ],
        pagination: { totalPages: 1 },
      });
    }
    const scope = "/api/classes/class-a/evaluations";
    if (path === `${scope}/dropped`) {
      return ok({ writable: false, entries: [], periods: [] });
    }
    if (path === `${scope}/active`) {
      return ok({
        writable: true,
        periods: [{ id: "period", startedAt, endedAt: null }],
        entries,
        bonusTotal: "0.25",
      });
    }
    if (!path.startsWith(`${scope}/active/entries/`)) return route.fallback();
    expect(request.method()).toBe("PUT");
    const draft = request.postDataJSON() as EntryDraft;
    expect(["EVALUATION", "REVERSAL"]).toContain(draft.kind);
    const id = path.split("/").at(-1)!;
    const sessionId =
      draft.kind === "EVALUATION" ? (draft.sessionId ?? null) : null;
    const periodId =
      draft.kind === "EVALUATION" ? (draft.periodId ?? null) : null;
    const entry = entries.find((item) => item.id === id) ?? {
      id,
      text: draft.text,
      kind: draft.kind,
      actorId: "teacher",
      actorName: "Test Teacher",
      createdAt: sessionStartsAt,
      points: null,
      sessionId,
      sessionStartsAt: sessionId ? sessionStartsAt : null,
      periodId,
      periodStartedAt: periodId ? startedAt : null,
      periodEndedAt: null,
      reversesId: draft.kind === "REVERSAL" ? draft.reversesId : null,
    };
    if (!entries.includes(entry)) entries.unshift(entry);
    if (sessionId && sessionWriteIds.push(id) === 1) {
      return route.fulfill({
        status: 503,
        json: { success: false, error: { message: "Connection interrupted" } },
      });
    }
    return ok(entry);
  });

  const evalView = page.getByRole("button", {
    name: "Evaluations",
    exact: true,
  });
  await evalView.click();
  const history = page.locator(".evaluation-history");
  await expect(
    page.getByRole("heading", { name: "Evaluation history" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Award bonus points" }),
  ).toHaveCount(0);
  await expect(page.getByText("Bonus total", { exact: false })).toHaveCount(0);
  const legacy = history
    .getByRole("listitem")
    .filter({ hasText: "Legacy bonus +0.25" });
  await expect(legacy).toContainText("Helped a classmate");
  await expect(legacy).toContainText("Test Teacher");
  await expect(legacy.getByRole("button")).toHaveCount(0);
  await expect(history).toContainText("Legacy bonus +0.5 (reversed)");
  await expect(
    history
      .getByRole("listitem")
      .filter({ hasText: "Duplicate award" })
      .getByRole("link", { name: "Original entry" }),
  ).toHaveAttribute("href", "#entry-reversed-bonus");

  const add = page.getByRole("button", { name: "Add evaluation" });
  const save = page.getByRole("button", { name: "Save entry" });
  await add.click();
  await expect(page.getByLabel("Points", { exact: true })).toHaveCount(0);
  await page.getByLabel("Evaluation note").fill("Participated actively");
  await save.click();
  await expect(history).toContainText("Participated actively");

  await add.click();
  await page.getByLabel("Evaluation context").selectOption("period");
  await page
    .getByRole("combobox", { name: "Enrollment period", exact: true })
    .selectOption("period");
  await page.getByLabel("Evaluation note").fill("Improved during the term");
  await save.click();
  await expect(history).toContainText("Improved during the term");
  await expect(history).toContainText("Enrollment period from");

  await add.click();
  await page.getByLabel("Evaluation context").selectOption("session");
  const sessions = page.getByRole("combobox", {
    name: "Completed session",
    exact: true,
  });
  await expect(sessions.getByRole("option")).toHaveCount(2);
  await sessions.selectOption("eligible");
  await page.getByLabel("Evaluation note").fill("Helped explain the exercise");
  await save.click();
  await expect(page.getByRole("alert")).toContainText("Connection interrupted");
  await save.click();
  const session = history
    .getByRole("listitem")
    .filter({ hasText: "Helped explain the exercise" });
  await expect(session).toContainText("Session on");
  await expect(session).toHaveCount(1);
  expect(sessionWriteIds).toHaveLength(2);
  expect(sessionWriteIds[1]).toBe(sessionWriteIds[0]);

  await session.getByRole("button", { name: "Reverse entry" }).click();
  await page.getByLabel("Reason").fill("Wrong session note");
  await save.click();
  await expect(session).toContainText("Evaluation (reversed)");
  await expect(
    history
      .getByRole("listitem")
      .filter({ hasText: "Wrong session note" })
      .getByRole("link", { name: "Original entry" }),
  ).toHaveAttribute("href", `#entry-${sessionWriteIds[0]}`);

  await page
    .getByRole("combobox", { name: "Student", exact: true })
    .selectOption("dropped");
  await expect(page.getByText("This enrollment is read-only.")).toBeVisible();
  await expect(add).toHaveCount(0);
  await page.getByRole("button", { name: "Academic grades" }).click();
  await expect(page.getByRole("table")).toContainText("7.80");
});
