import type { SessionStatus } from "../attendance/attendance.types";

export interface SessionRecord {
  id: string;
  classId: string;
  scheduleId: string | null;
  startsAt: string;
  endsAt: string;
  status: SessionStatus;
}

export interface CalendarSession extends SessionRecord {
  room: string | null;
  class: {
    id: string;
    name: string;
    subject: string | null;
    room: string | null;
  };
}

export interface CalendarParams {
  from: string;
  to: string;
  classId?: string;
  page?: number;
  limit?: number;
}

export interface CalendarData {
  items: CalendarSession[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

export interface SchedulePayload {
  dayOfWeek: number;
  startTime: string;
  endTime: string;
  room?: string | null;
}

export interface RecurringSchedule extends SchedulePayload {
  id: string;
  classId: string;
  room: string | null;
  isActive: boolean;
}

export interface ScheduleListData {
  items: RecurringSchedule[];
  total: number;
}

export type UpdateSchedulePayload = Partial<SchedulePayload>;

export interface CreateSessionPayload {
  startsAt: string;
  endsAt: string;
  scheduleId?: string | null;
}

export interface GenerationPayload {
  from: string;
  to: string;
  dryRun: boolean;
}

export interface PlannedSession {
  classId: string;
  teacherId: string;
  scheduleId: string;
  date: string;
  room: string | null;
  startsAt: string;
  endsAt: string;
  action: "CREATE" | "SKIP" | "CONFLICT";
  reason: string | null;
}

export interface GenerationResult {
  classId: string;
  from: string;
  to: string;
  dryRun: boolean;
  items: PlannedSession[];
  summary: {
    total: number;
    toCreate: number;
    skipped: number;
    conflicts: number;
  };
  created: number;
}
