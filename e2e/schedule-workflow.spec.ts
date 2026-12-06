import { test, expect, type Page } from "@playwright/test";

const DATE = "2026-12-07";

const classroom = {
  id: "class-a",
  name: "E2E Mathematics",
  subject: "Mathematics",
  room: "B202",
  teacher: {
    user: { fullName: "Test Teacher" },
  },
};

type Schedule = {
  id: string;
  classId: string;
  dayOfWeek: number;
  startTime: string;
  endTime: string;
  room: string | null;
  isActive: boolean;
};

type Status = "SCHEDULED" | "COMPLETED" | "CANCELLED";

function session(id: string, hour: string, status: Status, room: string) {
  return {
    id,
    classId: classroom.id,
    scheduleId: null as string | null,
    startsAt: `${DATE}T${hour}:00+07:00`,
    endsAt: `${DATE}T${hour}:30+07:00`,
    status,
    room,
    class: classroom,
  };
}

function list<T>(items: T[]) {
  return {
    items,
    pagination: {
      page: 1,
      limit: 200,
      total: items.length,
      totalPages: 1,
    },
  };
}

async function mockScheduleApi(page: Page, role = "ADMIN", conflict = false) {
  const schedules: Schedule[] = [
    {
      id: "schedule-one",
      classId: classroom.id,
      dayOfWeek: 1,
      startTime: "18:00",
      endTime: "19:30",
      room: "B202",
      isActive: true,
    },
  ];

  const sessions = [
    session("scheduled", "09:00", "SCHEDULED", "Room 101"),
    session("protected", "10:00", "SCHEDULED", "Room 102"),
    session("completed", "11:00", "COMPLETED", "Room 103"),
    session("cancelled", "13:00", "CANCELLED", "Room 104"),
  ];

  sessions[0].scheduleId = "schedule-one";

  const generationRequests: boolean[] = [];
  const deletionRequests: string[] = [];

  // Keep calendar dates deterministic.
  await page.clock.setFixedTime(new Date(`${DATE}T12:00:00+07:00`));

  await page.addInitScript(() => {
    const payload = btoa(
      JSON.stringify({
        exp: Math.floor(Date.now() / 1000) + 3600,
      }),
    );

    sessionStorage.setItem("classflow_access_token", `test.${payload}.test`);
  });

  // All API requests are intercepted.
  // Unexpected requests never reach the real backend.
  await page.route("**/api/**", async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname;
    const method = route.request().method();

    const ok = (data: unknown, status = 200) =>
      route.fulfill({
        status,
        json: { success: true, data },
      });

    const fail = (status: number, message: string) =>
      route.fulfill({
        status,
        json: {
          success: false,
          error: { code: "TEST_ERROR", message },
        },
      });

    if (path === "/api/auth/me") {
      return ok({
        user: {
          id: "test-user",
          fullName: "Test User",
          email: "test@example.com",
          role,
        },
      });
    }

    if (path === "/api/classes" && method === "GET") {
      return ok(list([classroom]));
    }

    if (path === "/api/calendar/sessions") {
      return ok(list(sessions));
    }

    if (path === "/api/classes/class-a/schedules") {
      if (method === "GET") {
        return ok({
          items: schedules,
          total: schedules.length,
        });
      }

      if (method === "POST") {
        const payload = route.request().postDataJSON();

        const item: Schedule = {
          ...payload,
          id: `schedule-${schedules.length + 1}`,
          classId: classroom.id,
          isActive: true,
        };

        schedules.push(item);

        return ok(item, 201);
      }
    }

    const statusMatch = path.match(/^\/api\/schedules\/([^/]+)\/status$/);

    if (statusMatch && method === "PATCH") {
      const item = schedules.find((s) => s.id === statusMatch[1]);

      if (!item) return fail(404, "Schedule not found.");

      const body = route.request().postDataJSON();
      item.isActive = body.isActive;

      return ok(item);
    }

    const scheduleMatch = path.match(/^\/api\/schedules\/([^/]+)$/);

    if (scheduleMatch) {
      const index = schedules.findIndex((s) => s.id === scheduleMatch[1]);

      if (index === -1) {
        return fail(404, "Schedule not found.");
      }

      if (method === "PATCH") {
        Object.assign(schedules[index], route.request().postDataJSON());

        return ok(schedules[index]);
      }

      if (method === "DELETE") {
        schedules.splice(index, 1);
        return route.fulfill({ status: 204 });
      }
    }

    if (
      path === "/api/classes/class-a/sessions/generate" &&
      method === "POST"
    ) {
      const body = route.request().postDataJSON();

      generationRequests.push(body.dryRun);

      const item = schedules.find((s) => s.isActive);

      if (!item) {
        return fail(409, "No active recurring schedules.");
      }

      const generated = {
        ...session("generated", "18:00", "SCHEDULED", "B202"),
        scheduleId: item.id,
        endsAt: `${DATE}T19:30:00+07:00`,
      };

      const exists = sessions.some((s) => s.id === generated.id);

      const action = conflict ? "CONFLICT" : exists ? "SKIP" : "CREATE";

      const created = !body.dryRun && action === "CREATE" ? 1 : 0;

      if (!body.dryRun && conflict) {
        return fail(409, "Session conflict.");
      }

      if (created) sessions.push(generated);

      return ok(
        {
          classId: classroom.id,
          from: body.from,
          to: body.to,
          dryRun: body.dryRun,
          created,
          summary: {
            total: 1,
            toCreate: action === "CREATE" ? 1 : 0,
            skipped: action === "SKIP" ? 1 : 0,
            conflicts: action === "CONFLICT" ? 1 : 0,
          },
          items: [
            {
              ...generated,
              teacherId: "teacher-one",
              date: DATE,
              action,
              reason: conflict ? "Room conflict." : null,
            },
          ],
        },
        created ? 201 : 200,
      );
    }

    const sessionMatch = path.match(/^\/api\/sessions\/([^/]+)$/);

    if (sessionMatch && method === "DELETE") {
      const id = sessionMatch[1];
      deletionRequests.push(id);

      if (id === "protected") {
        return fail(409, "Cannot delete a session with attendance.");
      }

      if (id === "completed") {
        return fail(409, "Completed sessions cannot be deleted.");
      }

      const index = sessions.findIndex((s) => s.id === id);

      if (index === -1) {
        return fail(404, "Session not found.");
      }

      sessions.splice(index, 1);

      return route.fulfill({ status: 204 });
    }

    return fail(501, `Unmocked API: ${method} ${path}`);
  });

  return {
    schedules,
    sessions,
    generationRequests,
    deletionRequests,
  };
}

async function openCalendar(page: Page) {
  await page.goto("/");

  await page
    .getByRole("button", {
      name: "Schedule",
      exact: true,
    })
    .click();

  await expect(page.locator(".sc-calendar")).toBeVisible();
}

async function openManager(page: Page) {
  await page
    .getByRole("button", {
      name: "Manage schedules",
      exact: true,
    })
    .click();

  const dialog = page.getByRole("dialog", {
    name: "Manage recurring schedules",
  });

  await expect(dialog).toBeVisible();

  return dialog;
}

function acceptConfirmation(page: Page) {
  page.once("dialog", (dialog) => dialog.accept());
}

// ======================================================
// E2E01 - RECURRING SCHEDULE CRUD
// ======================================================

test("E2E01 - Create, edit and delete recurring schedule", async ({ page }) => {
  const api = await mockScheduleApi(page);

  await openCalendar(page);
  const dialog = await openManager(page);

  await dialog.getByLabel("Day of week").selectOption("3");
  await dialog.getByLabel("Start time").fill("16:00");
  await dialog.getByLabel("End time").fill("17:30");
  await dialog.getByLabel("Room (optional)").fill("B303");

  await dialog
    .getByRole("button", {
      name: "Add schedule",
      exact: true,
    })
    .click();

  await expect(
    dialog.getByText("Schedule created.", { exact: true }),
  ).toBeVisible();

  const row = dialog.locator(".sc-manager-item").filter({
    hasText: "Wednesday",
  });

  await expect(row).toBeVisible();
  expect(api.schedules).toHaveLength(2);

  await row.getByRole("button", { name: "Edit", exact: true }).click();

  await dialog.getByLabel("End time").fill("18:00");

  await dialog
    .getByRole("button", {
      name: "Save changes",
    })
    .click();

  await expect(row).toContainText("16:00 – 18:00");

  acceptConfirmation(page);

  await row
    .getByRole("button", {
      name: "Delete",
      exact: true,
    })
    .click();

  await expect(row).toHaveCount(0);
  expect(api.schedules).toHaveLength(1);
});

// ======================================================
// E2E02 - LIFECYCLE
// ======================================================

test("E2E02 - Deactivate and reactivate schedule", async ({ page }) => {
  const api = await mockScheduleApi(page);

  await openCalendar(page);
  const dialog = await openManager(page);

  await dialog.getByLabel("From", { exact: true }).fill(DATE);
  await dialog.getByLabel("To", { exact: true }).fill(DATE);

  const preview = dialog.getByRole("button", {
    name: "Preview",
    exact: true,
  });

  acceptConfirmation(page);

  await dialog
    .getByRole("button", {
      name: "Deactivate",
      exact: true,
    })
    .click();

  await expect(dialog.getByText("Inactive", { exact: true })).toBeVisible();

  await expect(preview).toBeDisabled();

  expect(api.schedules[0].isActive).toBe(false);
  expect(api.sessions).toHaveLength(4);

  acceptConfirmation(page);

  await dialog
    .getByRole("button", {
      name: "Reactivate",
      exact: true,
    })
    .click();

  await expect(dialog.getByText("Active", { exact: true })).toBeVisible();

  await expect(preview).toBeEnabled();

  expect(api.schedules[0].isActive).toBe(true);
});

// ======================================================
// E2E03 - PREVIEW AND GENERATION
// ======================================================

test("E2E03 - Preview, generate and refresh calendar", async ({ page }) => {
  const api = await mockScheduleApi(page);

  await openCalendar(page);
  const dialog = await openManager(page);

  await dialog.getByLabel("From", { exact: true }).fill(DATE);
  await dialog.getByLabel("To", { exact: true }).fill(DATE);

  const generate = dialog.getByRole("button", {
    name: "Generate sessions",
    exact: true,
  });

  await expect(generate).toBeDisabled();

  await dialog
    .getByRole("button", {
      name: "Preview",
      exact: true,
    })
    .click();

  await expect(dialog.getByText(/To create: 1/)).toBeVisible();

  expect(api.generationRequests).toEqual([true]);
  expect(api.sessions).toHaveLength(4);

  acceptConfirmation(page);
  await generate.click();

  await expect(
    dialog.getByText("1 session(s) created.", {
      exact: true,
    }),
  ).toBeVisible();

  expect(api.generationRequests).toEqual([true, false]);
  expect(api.sessions).toHaveLength(5);

  await expect(generate).toBeDisabled();

  await dialog
    .getByRole("button", {
      name: "Close schedule manager",
    })
    .click();

  await expect(
    page.locator(".sc-agenda-entry").filter({
      hasText: "18:00",
    }),
  ).toBeVisible();
});

// ======================================================
// E2E04 - CONFLICT AND STALE PREVIEW
// ======================================================

test("E2E04 - Conflict blocks generation and date changes reset preview", async ({
  page,
}) => {
  const api = await mockScheduleApi(page, "ADMIN", true);

  await openCalendar(page);
  const dialog = await openManager(page);

  await dialog.getByLabel("From", { exact: true }).fill(DATE);
  await dialog.getByLabel("To", { exact: true }).fill(DATE);

  await dialog
    .getByRole("button", {
      name: "Preview",
      exact: true,
    })
    .click();

  await expect(dialog.getByText(/Conflicts: 1/)).toBeVisible();

  const generate = dialog.getByRole("button", {
    name: "Generate sessions",
    exact: true,
  });

  await expect(generate).toBeDisabled();

  await dialog
    .getByLabel("To", {
      exact: true,
    })
    .fill("2026-12-14");

  await expect(dialog.locator(".sc-generation-preview")).toHaveCount(0);

  await expect(generate).toBeDisabled();

  expect(api.generationRequests).toEqual([true]);
  expect(api.sessions).toHaveLength(4);
});

// ======================================================
// E2E05 - DELETE SESSION
// ======================================================

test("E2E05 - Delete valid sessions and protect attendance", async ({
  page,
}) => {
  const api = await mockScheduleApi(page);

  await openCalendar(page);

  const lesson = (room: string) =>
    page
      .locator(".sc-agenda-entry")
      .filter({ hasText: room })
      .getByRole("button", { name: "Session details" });

  // A protected session must not be deleted.
  await lesson("Room 102").click();

  let dialog = page.getByRole("dialog");

  acceptConfirmation(page);

  await dialog
    .getByRole("button", {
      name: "Delete lesson",
    })
    .click();

  await expect(dialog.getByRole("alert")).toContainText(
    "Cannot delete a session with attendance.",
  );

  expect(api.sessions.some((s) => s.id === "protected")).toBe(true);

  await dialog
    .getByRole("button", {
      name: "Close dialog",
    })
    .click();

  // Completed session has no delete button.
  await lesson("Room 103").click();

  dialog = page.getByRole("dialog");

  await expect(
    dialog.getByRole("button", {
      name: "Delete lesson",
    }),
  ).toHaveCount(0);

  await dialog
    .getByRole("button", {
      name: "Close dialog",
    })
    .click();

  // A cancelled session can be deleted.
  await lesson("Room 104").click();

  acceptConfirmation(page);

  await page
    .getByRole("dialog")
    .getByRole("button", {
      name: "Delete lesson",
    })
    .click();

  await expect(lesson("Room 104")).toHaveCount(0);

  // An unused scheduled session can also be deleted.
  await lesson("Room 101").click();

  acceptConfirmation(page);

  await page
    .getByRole("dialog")
    .getByRole("button", {
      name: "Delete lesson",
    })
    .click();

  await expect(lesson("Room 101")).toHaveCount(0);

  expect(api.deletionRequests).toEqual(["protected", "cancelled", "scheduled"]);

  expect(api.sessions).toHaveLength(2);
});

// ======================================================
// E2E06 - ROLE-BASED UI
// ======================================================

test("E2E06 - TEACHER can view but cannot modify schedules", async ({
  page,
}) => {
  const api = await mockScheduleApi(page, "TEACHER");

  await openCalendar(page);

  await expect(page.getByRole("button", { name: /Add lesson/ })).toHaveCount(0);

  await expect(
    page.getByRole("button", { name: "Manage schedules" }),
  ).toHaveCount(0);

  await page
    .locator(".sc-agenda-entry")
    .filter({
      hasText: "Room 101",
    })
    .getByRole("button", { name: "Session details" })
    .click();

  const dialog = page.getByRole("dialog");

  await expect(dialog).toBeVisible();

  await expect(
    dialog.getByRole("button", {
      name: /Edit lesson|Cancel lesson|Delete lesson/,
    }),
  ).toHaveCount(0);

  await expect(
    dialog.getByRole("button", {
      name: "View day",
    }),
  ).toBeVisible();

  expect(api.deletionRequests).toHaveLength(0);
  expect(api.generationRequests).toHaveLength(0);
});
