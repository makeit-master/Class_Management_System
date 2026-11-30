import { useEffect, useState, type FormEvent } from "react";

import { confirmNavigation } from "../../lib/unsaved-changes";
import { getClassSessions } from "../attendance/attendance.api";
import type { SessionListItem } from "../attendance/attendance.types";
import { getEnrollments } from "../enrollments/enrollment.api";
import type {
  EnrollmentListItem,
  EnrollmentStatus,
} from "../enrollments/enrollment.types";
import {
  getEvaluationHistory,
  saveEvaluationEntry,
  type EntryDraft,
  type EvaluationHistory,
} from "./evaluation.api";

type ClassProps = { classId: string; token: string };
type Props = ClassProps & {
  busy: boolean;
  setBusy: (value: boolean) => void;
  onDirty: (value: boolean) => void;
};
const dateTime = new Intl.DateTimeFormat("en-GB", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "Asia/Ho_Chi_Minh",
});
const dateLabel = (value: string) => dateTime.format(new Date(value));
const message = (error: unknown) =>
  error instanceof Error ? error.message : "Please try again.";

async function loadRoster(
  token: string,
  classId: string,
  status: EnrollmentStatus,
) {
  const items: EnrollmentListItem[] = [];
  let page = 1;
  let lastPage: number;
  do {
    const result = await getEnrollments(
      { classId, status, page, limit: 100 },
      token,
    );
    items.push(...result.items);
    lastPage = result.pagination.totalPages;
    page++;
  } while (page <= lastPage);
  return items;
}

export function ClassEvaluations(props: Props) {
  const { token, classId, busy, onDirty } = props;
  const [roster, setRoster] = useState<EnrollmentListItem[]>();
  const [enrollmentId, setEnrollmentId] = useState("");
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let current = true;
    void Promise.all([
      loadRoster(token, classId, "ACTIVE"),
      loadRoster(token, classId, "DROPPED"),
    ]).then(
      ([active, dropped]) => {
        if (!current) return;
        // An enrollment can change status between the two requests.
        const items = [
          ...new Map(
            [...active, ...dropped].map((item) => [item.id, item]),
          ).values(),
        ];
        setRoster(items);
        setEnrollmentId(items[0]?.id ?? "");
      },
      (failure: unknown) => {
        if (current) setError(message(failure));
      },
    );
    return () => {
      current = false;
    };
  }, [classId, token, attempt]);

  if (error)
    return (
      <p role="alert">
        {error}{" "}
        <button
          onClick={() => {
            setError("");
            setAttempt(attempt + 1);
          }}
        >
          Retry
        </button>
      </p>
    );
  if (!roster) return <p role="status">Loading enrollments...</p>;
  if (!roster.length) return <p>No students are enrolled in this class.</p>;
  return (
    <>
      <label className="gradebook-class">
        Student
        <select
          value={enrollmentId}
          disabled={busy}
          onChange={(event) => {
            if (!confirmNavigation()) return;
            onDirty(false);
            setEnrollmentId(event.target.value);
          }}
        >
          {roster.map(({ id, student, status }) => (
            <option key={id} value={id}>
              {student.fullName} ({student.studentCode})
              {status === "DROPPED"
                ? " - Dropped"
                : student.archivedAt
                  ? " - Archived"
                  : ""}
            </option>
          ))}
        </select>
      </label>
      <StudentEvaluation
        key={enrollmentId}
        {...props}
        enrollmentId={enrollmentId}
      />
    </>
  );
}

function SessionPicker({
  token,
  classId,
  periods,
  value,
  onChange,
}: ClassProps & {
  periods: EvaluationHistory["periods"];
  value: string;
  onChange: (id: string) => void;
}) {
  const [sessions, setSessions] = useState<SessionListItem[]>();
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let current = true;
    async function load() {
      const matches: SessionListItem[] = [];
      let page = 1;
      let lastPage: number;
      do {
        const result = await getClassSessions(token, classId, {
          status: "COMPLETED",
          page,
          limit: 100,
        });
        if (!current) return;
        matches.push(
          ...result.items.filter(({ startsAt }) =>
            periods.some(
              ({ startedAt, endedAt }) =>
                Date.parse(startedAt) <= Date.parse(startsAt) &&
                (!endedAt || Date.parse(endedAt) > Date.parse(startsAt)),
            ),
          ),
        );
        lastPage = result.pagination.totalPages;
        page++;
      } while (page <= lastPage);
      setSessions(matches);
    }
    void load().catch((failure: unknown) => {
      if (current) setError(message(failure));
    });
    return () => {
      current = false;
    };
  }, [token, classId, periods, attempt]);

  if (error)
    return (
      <p role="alert">
        {error}{" "}
        <button
          type="button"
          onClick={() => {
            setError("");
            setAttempt(attempt + 1);
          }}
        >
          Retry sessions
        </button>
      </p>
    );
  if (!sessions) return <p role="status">Loading completed sessions...</p>;
  if (!sessions.length)
    return <p>No completed sessions during this enrollment.</p>;
  return (
    <label>
      Completed session
      <select
        value={value}
        required
        onChange={(event) => onChange(event.target.value)}
      >
        <option value="">Choose a session</option>
        {sessions.map(({ id, startsAt }) => (
          <option key={id} value={id}>
            {dateLabel(startsAt)}
          </option>
        ))}
      </select>
    </label>
  );
}

function StudentEvaluation({
  token,
  classId,
  enrollmentId,
  busy,
  setBusy,
  onDirty,
}: Props & { enrollmentId: string }) {
  const [history, setHistory] = useState<EvaluationHistory>();
  const [attempt, setAttempt] = useState(0);
  const [loadError, setLoadError] = useState("");
  const [saveError, setSaveError] = useState("");
  const [saved, setSaved] = useState(false);
  const [draft, setDraft] = useState<EntryDraft>();
  const [context, setContext] = useState("general");
  const [entryId, setEntryId] = useState<string>();

  useEffect(() => {
    let current = true;
    void getEvaluationHistory(token, classId, enrollmentId).then(
      (value) => {
        if (current) setHistory(value);
      },
      (failure: unknown) => {
        if (current) setLoadError(message(failure));
      },
    );
    return () => {
      current = false;
    };
  }, [token, classId, enrollmentId, attempt]);

  function edit(value?: EntryDraft) {
    setDraft(value);
    onDirty(Boolean(value));
    setSaveError("");
    setSaved(false);
  }

  function open(value?: EntryDraft) {
    edit(value);
    setEntryId(undefined);
    setContext("general");
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!draft || busy) return;
    setSaved(false);
    setSaveError("");
    if (!draft.text.trim()) {
      setSaveError("Enter a note or reason.");
      return;
    }
    if (draft.kind === "BONUS" && !/[1-9]/.test(draft.points)) {
      setSaveError("Enter a positive amount of bonus points.");
      return;
    }
    const id = entryId ?? crypto.randomUUID();
    setEntryId(id);
    setBusy(true);
    try {
      await saveEvaluationEntry(token, classId, enrollmentId, id, draft);
      open();
      setSaved(true);
      setHistory(undefined);
      setAttempt(attempt + 1);
    } catch (failure) {
      setSaveError(message(failure));
    } finally {
      setBusy(false);
    }
  }

  if (loadError)
    return (
      <p role="alert">
        {loadError}{" "}
        <button
          onClick={() => {
            setLoadError("");
            setAttempt(attempt + 1);
          }}
        >
          Retry history
        </button>
      </p>
    );
  if (!history) return <p role="status">Loading evaluation history...</p>;
  const reversed = new Set(history.entries.map(({ reversesId }) => reversesId));
  return (
    <div className="evaluation-panel">
      <p>
        <strong>Bonus total</strong> {history.bonusTotal}
      </p>
      {saved && <p role="status">Entry saved.</p>}
      {!history.writable && <p>This enrollment is read-only.</p>}
      {history.writable && !draft && (
        <div className="gradebook-actions">
          <button onClick={() => open({ kind: "EVALUATION", text: "" })}>
            Add evaluation
          </button>
          <button onClick={() => open({ kind: "BONUS", text: "", points: "" })}>
            Award bonus points
          </button>
        </div>
      )}
      {draft && (
        <form
          onSubmit={(event) => {
            void save(event);
          }}
        >
          <fieldset className="evaluation-editor" disabled={busy}>
            <legend>
              {draft.kind === "REVERSAL"
                ? "Reverse entry"
                : draft.kind === "BONUS"
                  ? "Award bonus points"
                  : "Add evaluation"}
            </legend>
            {draft.kind === "REVERSAL" && (
              <p>
                The original entry and your reason will stay in the history.
              </p>
            )}
            {draft.kind === "BONUS" && (
              <label>
                Points
                <input
                  required
                  inputMode="decimal"
                  pattern="[0-9]{1,35}(\.[0-9]{1,30})?"
                  value={draft.points}
                  onChange={(event) =>
                    edit({ ...draft, points: event.target.value })
                  }
                />
              </label>
            )}
            {draft.kind === "EVALUATION" && (
              <>
                <label>
                  Evaluation context
                  <select
                    value={context}
                    onChange={(event) => {
                      setContext(event.target.value);
                      edit({ kind: "EVALUATION", text: draft.text });
                    }}
                  >
                    <option value="general">General</option>
                    <option value="session">Completed session</option>
                    <option value="period">Enrollment period</option>
                  </select>
                </label>
                {context === "session" && (
                  <SessionPicker
                    token={token}
                    classId={classId}
                    periods={history.periods}
                    value={draft.sessionId ?? ""}
                    onChange={(sessionId) =>
                      edit({ ...draft, sessionId: sessionId || undefined })
                    }
                  />
                )}
                {context === "period" && (
                  <label>
                    Enrollment period
                    <select
                      required
                      value={draft.periodId ?? ""}
                      onChange={(event) =>
                        edit({
                          ...draft,
                          periodId: event.target.value || undefined,
                        })
                      }
                    >
                      <option value="">Choose a period</option>
                      {history.periods.map(({ id, startedAt, endedAt }) => (
                        <option key={id} value={id}>
                          {dateLabel(startedAt)} to{" "}
                          {endedAt ? dateLabel(endedAt) : "ongoing"}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
              </>
            )}
            <label>
              {draft.kind === "EVALUATION" ? "Evaluation note" : "Reason"}
              <textarea
                value={draft.text}
                required
                maxLength={2000}
                rows={3}
                onChange={(event) =>
                  edit({ ...draft, text: event.target.value })
                }
              />
            </label>
            {saveError && <p role="alert">{saveError}</p>}
            <div className="gradebook-actions">
              <button
                className="gradebook-primary"
                disabled={
                  draft.kind === "EVALUATION" &&
                  ((context === "session" && !draft.sessionId) ||
                    (context === "period" && !draft.periodId))
                }
              >
                {busy ? "Saving..." : "Save entry"}
              </button>
              <button type="button" onClick={() => open()}>
                Cancel
              </button>
            </div>
          </fieldset>
        </form>
      )}
      <h3>Evaluation and bonus history</h3>
      {!history.entries.length && <p>No entries yet.</p>}
      <ul className="evaluation-history">
        {history.entries.map((entry) => (
          <li key={entry.id} id={`entry-${entry.id}`}>
            <div>
              <strong>
                {entry.kind === "BONUS"
                  ? `Bonus +${entry.points}`
                  : entry.kind === "REVERSAL"
                    ? "Reversal"
                    : "Evaluation"}
              </strong>
              {reversed.has(entry.id) && " (reversed)"}
            </div>
            <p className="evaluation-note">{entry.text}</p>
            <small>
              {entry.actorName} · {dateLabel(entry.createdAt)}
            </small>
            {entry.sessionStartsAt && (
              <p>Session on {dateLabel(entry.sessionStartsAt)}</p>
            )}
            {entry.periodStartedAt && (
              <p>
                Enrollment period from {dateLabel(entry.periodStartedAt)}
                {entry.periodEndedAt
                  ? ` to ${dateLabel(entry.periodEndedAt)}`
                  : " (open when recorded)"}
              </p>
            )}
            {entry.reversesId && (
              <a href={`#entry-${entry.reversesId}`}>Original entry</a>
            )}
            {history.writable &&
              !draft &&
              entry.kind !== "REVERSAL" &&
              !reversed.has(entry.id) && (
                <button
                  onClick={() =>
                    open({ kind: "REVERSAL", text: "", reversesId: entry.id })
                  }
                >
                  Reverse entry
                </button>
              )}
          </li>
        ))}
      </ul>
    </div>
  );
}
