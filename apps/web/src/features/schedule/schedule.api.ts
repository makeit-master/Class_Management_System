import { apiClient } from "../../lib/api-client";

import type {
  CalendarData,
  CalendarParams,
  CalendarSession,
  RecurringSchedule,
  ScheduleListData,
  SchedulePayload,
  UpdateSchedulePayload,
  CreateSessionPayload,
  SessionRecord,
  GenerationPayload,
  GenerationResult,
} from "./schedule.types";

// Calendar sessions
export function getCalendarSessions(
  token: string,
  params: CalendarParams,
  signal?: AbortSignal,
): Promise<CalendarData> {
  const query = new URLSearchParams({
    from: params.from,
    to: params.to,
    page: String(params.page ?? 1),
    limit: String(params.limit ?? 100),
  });

  if (params.classId) {
    query.set("classId", params.classId);
  }

  return apiClient<CalendarData>(`/calendar/sessions?${query.toString()}`, {
    token,
    signal,
  });
}

// Load all pages for the selected calendar period.
export async function getAllCalendarSessions(
  token: string,
  params: Omit<CalendarParams, "page" | "limit">,
  signal?: AbortSignal,
): Promise<CalendarSession[]> {
  const items: CalendarSession[] = [];
  let page = 1;

  while (true) {
    const result = await getCalendarSessions(
      token,
      { ...params, page, limit: 200 },
      signal,
    );

    items.push(...result.items);

    if (page >= result.pagination.totalPages) {
      break;
    }

    page++;
  }

  return items;
}

// List recurring schedules
export function getClassSchedules(
  token: string,
  classId: string,
  signal?: AbortSignal,
): Promise<ScheduleListData> {
  return apiClient<ScheduleListData>(
    `/classes/${encodeURIComponent(classId)}/schedules`,
    { token, signal },
  );
}

// Schedule detail
export function getSchedule(
  token: string,
  scheduleId: string,
): Promise<RecurringSchedule> {
  return apiClient<RecurringSchedule>(
    `/schedules/${encodeURIComponent(scheduleId)}`,
    { token },
  );
}

// Create recurring schedule
export function createSchedule(
  token: string,
  classId: string,
  payload: SchedulePayload,
): Promise<RecurringSchedule> {
  return apiClient<RecurringSchedule>(
    `/classes/${encodeURIComponent(classId)}/schedules`,
    {
      token,
      method: "POST",
      body: JSON.stringify(payload),
    },
  );
}

// Update recurring schedule
export function updateSchedule(
  token: string,
  scheduleId: string,
  payload: UpdateSchedulePayload,
): Promise<RecurringSchedule> {
  return apiClient<RecurringSchedule>(
    `/schedules/${encodeURIComponent(scheduleId)}`,
    {
      token,
      method: "PATCH",
      body: JSON.stringify(payload),
    },
  );
}

// Delete recurring schedule
export function deleteSchedule(
  token: string,
  scheduleId: string,
): Promise<void> {
  return apiClient<void>(`/schedules/${encodeURIComponent(scheduleId)}`, {
    token,
    method: "DELETE",
  });
}

// Create a single class session
export function createClassSession(
  token: string,
  classId: string,
  payload: CreateSessionPayload,
): Promise<SessionRecord> {
  return apiClient<SessionRecord>(
    `/classes/${encodeURIComponent(classId)}/sessions`,
    {
      token,
      method: "POST",
      body: JSON.stringify(payload),
    },
  );
}

// Preview or generate recurring sessions
export function generateSessions(
  token: string,
  classId: string,
  payload: GenerationPayload,
): Promise<GenerationResult> {
  return apiClient<GenerationResult>(
    `/classes/${encodeURIComponent(classId)}/sessions/generate`,
    {
      token,
      method: "POST",
      body: JSON.stringify(payload),
    },
  );
}

export function updateClassSession(
  token: string,
  sessionId: string,
  payload: Partial<CreateSessionPayload>,
): Promise<SessionRecord> {
  return apiClient<SessionRecord>(
    `/sessions/${encodeURIComponent(sessionId)}`,
    {
      token,
      method: "PATCH",
      body: JSON.stringify(payload),
    },
  );
}

export function cancelClassSession(
  token: string,
  sessionId: string,
): Promise<SessionRecord> {
  return apiClient<SessionRecord>(
    `/sessions/${encodeURIComponent(sessionId)}/cancel`,
    {
      token,
      method: "PATCH",
    },
  );
}

export function updateScheduleStatus(
  token: string,
  scheduleId: string,
  isActive: boolean,
): Promise<RecurringSchedule> {
  return apiClient<RecurringSchedule>(
    `/schedules/${encodeURIComponent(scheduleId)}/status`,
    {
      token,
      method: "PATCH",
      body: JSON.stringify({ isActive }),
    },
  );
}

export function deleteClassSession(
  token: string,
  sessionId: string,
): Promise<void> {
  return apiClient<void>(`/sessions/${encodeURIComponent(sessionId)}`, {
    token,
    method: "DELETE",
  });
}
