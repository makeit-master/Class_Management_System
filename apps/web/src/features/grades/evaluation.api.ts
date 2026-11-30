import { apiClient } from "../../lib/api-client";

type Period = { id: string; startedAt: string; endedAt: string | null };
export type EntryDraft =
  | { kind: "EVALUATION"; text: string; sessionId?: string; periodId?: string }
  | { kind: "BONUS"; text: string; points: string }
  | { kind: "REVERSAL"; text: string; reversesId: string };

export type EvaluationEntry = {
  id: string;
  kind: EntryDraft["kind"];
  text: string;
  points: string | null;
  actorId: string;
  actorName: string;
  createdAt: string;
  sessionId: string | null;
  sessionStartsAt: string | null;
  periodId: string | null;
  periodStartedAt: string | null;
  periodEndedAt: string | null;
  reversesId: string | null;
};

export type EvaluationHistory = {
  writable: boolean;
  periods: Period[];
  entries: EvaluationEntry[];
  bonusTotal: string;
};

function historyPath(classId: string, enrollmentId: string) {
  return `/classes/${encodeURIComponent(classId)}/evaluations/${encodeURIComponent(enrollmentId)}`;
}

export function getEvaluationHistory(
  token: string,
  classId: string,
  enrollmentId: string,
) {
  return apiClient<EvaluationHistory>(historyPath(classId, enrollmentId), {
    token,
  });
}

export function saveEvaluationEntry(
  token: string,
  classId: string,
  enrollmentId: string,
  id: string,
  draft: EntryDraft,
) {
  return apiClient<EvaluationEntry>(
    `${historyPath(classId, enrollmentId)}/entries/${encodeURIComponent(id)}`,
    {
      token,
      method: "PUT",
      body: JSON.stringify(draft),
    },
  );
}
