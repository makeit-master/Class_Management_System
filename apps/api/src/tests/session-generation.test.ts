import assert from "node:assert/strict";
import { test } from "node:test";
import { planSessions } from "../services/session-generation.js";

const input = {
  classId: "class-a",
  teacherId: "teacher-a",
  classRoom: "B202",
  from: "2026-12-01",
  to: "2026-12-31",
  schedules: [
    {
      id: "schedule-a",
      dayOfWeek: 1,
      startTime: "18:00",
      endTime: "19:30",
      room: null,
    },
  ],
  existing: [],
} satisfies Parameters<typeof planSessions>[0];

test("Generate four Monday sessions", () => {
  const result = planSessions(input);

  assert.equal(result.summary.toCreate, 4);
  assert.equal(result.summary.conflicts, 0);

  assert.deepEqual(
    result.items.map((s) => s.date),
    ["2026-12-07", "2026-12-14", "2026-12-21", "2026-12-28"],
  );
});

test("Convert Vietnam local time to UTC", () => {
  const result = planSessions(input);

  assert.equal(
    result.items[0].startsAt.toISOString(),
    "2026-12-07T11:00:00.000Z",
  );
});

test("Repeated generation does not duplicate sessions", () => {
  const first = planSessions(input);

  const second = planSessions({
    ...input,
    existing: first.items.map((s, index) => ({
      ...s,
      id: `session-${index}`,
      status: "SCHEDULED" as const,
    })),
  });

  assert.equal(second.summary.toCreate, 0);
  assert.equal(second.summary.skipped, 4);
});

test("Preserve completed and cancelled sessions", () => {
  for (const status of ["COMPLETED", "CANCELLED"] as const) {
    const first = planSessions(input).items[0];

    const result = planSessions({
      ...input,
      existing: [{ ...first, id: "existing", status }],
    });

    assert.equal(result.summary.skipped, 1);
    assert.equal(result.summary.toCreate, 3);
  }
});

test("Detect same-teacher and same-room conflicts", () => {
  const first = planSessions(input).items[0];

  const conflicts = [
    {
      ...first,
      classId: "class-b",
      room: "B203",
    },
    {
      ...first,
      classId: "class-b",
      teacherId: "teacher-b",
      room: "b202",
    },
  ];

  for (const conflict of conflicts) {
    const result = planSessions({
      ...input,
      existing: [
        {
          ...conflict,
          id: "existing",
          status: "SCHEDULED",
        },
      ],
    });

    assert.equal(result.summary.conflicts, 1);
    assert.equal(result.summary.toCreate, 3);
  }
});

test("Allow adjacent sessions", () => {
  const first = planSessions(input).items[0];

  const result = planSessions({
    ...input,
    existing: [
      {
        ...first,
        id: "existing",
        startsAt: new Date("2026-12-07T09:30:00Z"),
        endsAt: first.startsAt,
        status: "SCHEDULED",
      },
    ],
  });

  assert.equal(result.summary.conflicts, 0);
  assert.equal(result.summary.toCreate, 4);
});

test("Include both date-range boundaries", () => {
  const result = planSessions({
    ...input,
    from: "2026-12-07",
    to: "2026-12-07",
  });

  assert.equal(result.summary.toCreate, 1);
});

test("Empty schedules produce no sessions", () => {
  const result = planSessions({
    ...input,
    schedules: [],
  });

  assert.equal(result.summary.total, 0);
});
