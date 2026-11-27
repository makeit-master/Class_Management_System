type ScheduleTemplate = {
  id: string;
  dayOfWeek: number;
  startTime: string;
  endTime: string;
  room: string | null;
};

type SessionSlot = {
  classId: string;
  teacherId: string;
  room: string | null;
  startsAt: Date;
  endsAt: Date;
};

type ExistingSession = SessionSlot & {
  id: string;
  status: "SCHEDULED" | "COMPLETED" | "CANCELLED";
};

type Candidate = SessionSlot & {
  scheduleId: string;
  date: string;
};

type PlannedSession = Candidate & {
  action: "CREATE" | "SKIP" | "CONFLICT";
  reason: string | null;
};

type GenerationInput = {
  classId: string;
  teacherId: string;
  classRoom: string | null;
  from: string;
  to: string;
  schedules: ScheduleTemplate[];
  existing: ExistingSession[];
};

const DAY_MS = 86_400_000;

function normalizeRoom(room: string | null): string {
  return (room ?? "").trim().toLowerCase();
}

function overlaps(a: SessionSlot, b: SessionSlot): boolean {
  return a.startsAt < b.endsAt && b.startsAt < a.endsAt;
}

function sharesResource(a: SessionSlot, b: SessionSlot): boolean {
  const roomA = normalizeRoom(a.room);
  const roomB = normalizeRoom(b.room);

  return (
    a.classId === b.classId ||
    a.teacherId === b.teacherId ||
    (roomA !== "" && roomA === roomB)
  );
}

export function planSessions(input: GenerationInput) {
  const candidates: Candidate[] = [];

  const start = Date.parse(`${input.from}T00:00:00Z`);
  const end = Date.parse(`${input.to}T00:00:00Z`);

  for (let timestamp = start; timestamp <= end; timestamp += DAY_MS) {
    const day = new Date(timestamp);
    const date = day.toISOString().slice(0, 10);
    const weekday = day.getUTCDay() || 7;

    for (const schedule of input.schedules) {
      if (schedule.dayOfWeek !== weekday) continue;

      candidates.push({
        classId: input.classId,
        teacherId: input.teacherId,
        scheduleId: schedule.id,
        room: schedule.room ?? input.classRoom,
        date,

        startsAt: new Date(`${date}T${schedule.startTime}:00+07:00`),

        endsAt: new Date(`${date}T${schedule.endTime}:00+07:00`),
      });
    }
  }

  candidates.sort(
    (a, b) =>
      a.startsAt.getTime() - b.startsAt.getTime() ||
      a.scheduleId.localeCompare(b.scheduleId),
  );

  const items: PlannedSession[] = [];
  const accepted: Candidate[] = [];

  for (const candidate of candidates) {
    const sameStart = input.existing.find(
      (session) =>
        session.classId === candidate.classId &&
        session.startsAt.getTime() === candidate.startsAt.getTime(),
    );

    if (sameStart) {
      const canSkip =
        sameStart.status === "CANCELLED" ||
        sameStart.endsAt.getTime() === candidate.endsAt.getTime();

      items.push({
        ...candidate,
        action: canSkip ? "SKIP" : "CONFLICT",
        reason:
          sameStart.status === "CANCELLED"
            ? "Session was cancelled"
            : canSkip
              ? "Session already exists"
              : "Existing session has a different end time",
      });

      continue;
    }

    const existingConflict = input.existing.some(
      (session) =>
        session.status !== "CANCELLED" &&
        overlaps(candidate, session) &&
        sharesResource(candidate, session),
    );

    const plannedConflict = accepted.some(
      (session) =>
        overlaps(candidate, session) && sharesResource(candidate, session),
    );

    if (existingConflict || plannedConflict) {
      items.push({
        ...candidate,
        action: "CONFLICT",
        reason: "Class, teacher, or room conflict",
      });

      continue;
    }

    accepted.push(candidate);

    items.push({
      ...candidate,
      action: "CREATE",
      reason: null,
    });
  }

  return {
    items,
    summary: {
      total: items.length,
      toCreate: accepted.length,
      skipped: items.filter((item) => item.action === "SKIP").length,
      conflicts: items.filter((item) => item.action === "CONFLICT").length,
    },
  };
}
