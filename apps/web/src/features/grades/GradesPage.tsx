import { useLocale } from "../../lib/i18n";
import { useEffect, useState, type FormEvent } from "react";
import { useAuth } from "../../auth/auth-context";
import { getClasses, type ClassRecord } from "../../classes/class-api";
import {
  confirmNavigation,
  useUnsavedChangesGuard,
} from "../../lib/unsaved-changes";
import {
  deleteAssessment,
  getGradebook,
  saveAssessment,
  saveGrades,
  type Assessment,
  type Gradebook,
  type GradeEdit,
} from "./gradebook.api";
import { ClassEvaluations } from "./ClassEvaluations";
import "../../styles/features/grades/Grades.css";

type Draft = Omit<GradeEdit, "score"> & { value: string; maxScore: string };
type ColumnForm = {
  id?: string;
  title: string;
  maxScore: string;
  weight: string;
};

function errorMessage(error: unknown) {
  return error instanceof Error
    ? error.message
    : "Something went wrong. Please try again.";
}

function scoreNumber(value: string, max: string) {
  if (!/^\d+(?:\.\d{1,2})?$/.test(value)) return undefined;
  const score = Number(value);
  return score <= Number(max) ? score : undefined;
}

function ClassGradebook({
  token,
  classId,
  onDirty,
  busy,
  setBusy,
}: {
  token: string;
  classId: string;
  onDirty: (dirty: boolean) => void;
  busy: boolean;
  setBusy: (busy: boolean) => void;
}) {
  const { errorText, t } = useLocale();
  const [book, setBook] = useState<Gradebook>();
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [editor, setEditor] = useState<ColumnForm>();
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [search, setSearch] = useState("");
  const changes = Object.values(drafts);
  const hasInvalidScore = changes.some(
    ({ value, maxScore }) => scoreNumber(value, maxScore) === undefined,
  );

  useEffect(() => {
    let current = true;
    void getGradebook(token, classId).then(
      (result) => {
        if (current) setBook(result);
      },
      (failure: unknown) => {
        if (current) setError(errorMessage(failure));
      },
    );
    return () => {
      current = false;
    };
  }, [token, classId, attempt]);

  function changeScore(
    assessment: Assessment,
    enrollmentId: string,
    saved: string,
    value: string,
  ) {
    const key = `${enrollmentId}:${assessment.id}`;
    const next = { ...drafts };
    if (
      value === saved ||
      (saved !== "" &&
        scoreNumber(value, assessment.maxScore) === Number(saved))
    ) {
      delete next[key];
    } else if (Object.hasOwn(next, key) || changes.length < 100) {
      next[key] = {
        enrollmentId,
        assessmentId: assessment.id,
        value,
        maxScore: assessment.maxScore,
      };
    } else {
      setError("Save the current 100 changes before editing more scores.");
      return;
    }
    setError("");
    setNotice("");
    setDrafts(next);
    onDirty(Object.keys(next).length > 0);
  }

  async function perform(run: () => Promise<void>) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await run();
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy(false);
    }
  }

  async function refreshAfterSave(message: string) {
    try {
      setBook(await getGradebook(token, classId));
      setNotice(message);
    } catch (failure) {
      setBook(undefined);
      setError(
        `${message} Could not reload the gradebook. ${errorMessage(failure)}`,
      );
    }
  }

  function submitGrades() {
    if (!book || hasInvalidScore || !changes.length) return;
    void perform(async () => {
      await saveGrades(
        token,
        classId,
        changes.map(({ enrollmentId, assessmentId, value }) => ({
          enrollmentId,
          assessmentId,
          score: Number(value),
        })),
      );
      await refreshAfterSave("Grades saved.");
      setDrafts({});
      onDirty(false);
    });
  }

  function submitAssessment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!book || !editor || changes.length) return;
    const maxScore = scoreNumber(editor.maxScore, "999999.99");
    if (!maxScore || !editor.title.trim()) {
      setError(
        "Enter a title and a positive maximum score with up to two decimal places.",
      );
      return;
    }
    const weight =
      editor.weight === "" ? null : scoreNumber(editor.weight, "999.99");
    if (weight === undefined || weight === 0) {
      setError(
        "Enter a weight from 0.01 to 999.99 with up to two decimal places, or leave it blank.",
      );
      return;
    }
    const title = editor.title.trim();
    const original = book.assessments.find(({ id }) => id === editor.id);
    const fields = {
      ...(original?.title !== title && { title }),
      ...(Number(original?.maxScore) !== maxScore && { maxScore }),
      ...((original?.weight == null ? null : Number(original.weight)) !==
        weight && { weight }),
    };
    if (!Object.keys(fields).length) {
      setEditor(undefined);
      return;
    }
    void perform(async () => {
      await saveAssessment(token, classId, editor.id, fields);
      setEditor(undefined);
      await refreshAfterSave("Assessment saved.");
    });
  }

  function removeColumn(assessment: Assessment) {
    if (
      !book ||
      changes.length ||
      !window.confirm(t("Delete assessment “{name}”?", { name: assessment.title }))
    )
      return;
    void perform(async () => {
      await deleteAssessment(token, classId, assessment.id);
      setEditor(undefined);
      await refreshAfterSave("Assessment deleted.");
    });
  }

  if (!book)
    return error ? (
      <div role="alert">
        {errorText(error)}{" "}
        <button
          onClick={() => {
            setError("");
            setAttempt(attempt + 1);
          }}
        >
          {t("Retry")}
        </button>
      </div>
    ) : (
      <p role="status">{t("Loading gradebook…")}</p>
    );

  const term = search.trim().toLowerCase();
  const visible = book.enrollments.filter(
    ({ student }) =>
      student.fullName.toLowerCase().includes(term) ||
      student.studentCode.toLowerCase().includes(term),
  );

  return (
    <>
      <div className="gradebook-toolbar">
        <label>
          {t("Find a student")}{" "}
          <input
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </label>
        <div className="gradebook-actions">
          <button
            disabled={busy || !!changes.length}
            onClick={() =>
              setEditor({ title: "", maxScore: "100", weight: "" })
            }
          >
            {t("Add assessment")}
          </button>
          <button
            disabled={busy || !changes.length}
            onClick={() => {
              setDrafts({});
              onDirty(false);
              setError("");
            }}
          >
            {t("Discard edits")}
          </button>
          <button
            className="gradebook-primary"
            disabled={busy || !changes.length || hasInvalidScore}
            onClick={submitGrades}
          >
            {t("Save grades")}{changes.length ? ` (${changes.length})` : ""}
          </button>
        </div>
      </div>

      {error && (
        <p className="gradebook-error" role="alert">
          {errorText(error)}
        </p>
      )}
      {notice && <p role="status">{t(notice)}</p>}
      {changes.length > 0 && <p role="status">{t("Unsaved grade changes")}</p>}
      {book.assessments.length > 0 && (
        <p className="gradebook-help">
          {t("Averages use saved scores. Blank scores are ungraded and excluded. Zero counts. Weights are relative and can add up to any total. Leave every weight blank to use equal weights.")}
        </p>
      )}
      {book.weightMode === "incomplete" && (
        <p className="gradebook-error" role="alert">
          {t("Weight configuration is incomplete. Set a positive weight for every assessment or clear all weights to show averages.")}
        </p>
      )}
      {hasInvalidScore && (
        <p className="gradebook-error">
          {t("Use a score from 0 to the column maximum, with up to two decimal places. To undo a cleared score, discard edits or re-enter the score.")}
        </p>
      )}

      {editor && (
        <form className="gradebook-editor" onSubmit={submitAssessment}>
          <label>
            {t("Assessment title")}
            <input
              required
              maxLength={120}
              value={editor.title}
              disabled={busy}
              onChange={(event) =>
                setEditor({ ...editor, title: event.target.value })
              }
            />
          </label>
          <label>
            {t("Maximum score")}
            <input
              type="number"
              min="0.01"
              max="999999.99"
              step="0.01"
              required
              value={editor.maxScore}
              disabled={busy}
              onChange={(event) =>
                setEditor({ ...editor, maxScore: event.target.value })
              }
            />
          </label>
          <label>
            {t("Relative weight (optional)")}
            <input
              type="number"
              min="0.01"
              max="999.99"
              step="0.01"
              value={editor.weight}
              disabled={busy}
              onChange={(event) =>
                setEditor({ ...editor, weight: event.target.value })
              }
            />
          </label>
          <button type="submit" disabled={busy || !!changes.length}>
            {t("Save assessment")}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => setEditor(undefined)}
          >
            {t("Cancel")}
          </button>
          {editor.id && (
            <button
              type="button"
              disabled={busy || !!changes.length}
              onClick={() => {
                const assessment = book.assessments.find(
                  ({ id }) => id === editor.id,
                );
                if (assessment) removeColumn(assessment);
              }}
            >
              {t("Delete assessment")}
            </button>
          )}
        </form>
      )}

      {!book.assessments.length && (
        <p>{t("Add an assessment to start entering grades.")}</p>
      )}
      <div
        className="gradebook-table"
        tabIndex={0}
        aria-label={t("Gradebook table")}
        role="region"
      >
        <table>
          <thead>
            <tr>
              <th scope="col">{t("Student")}</th>
              {book.assessments.map((assessment) => (
                <th key={assessment.id} scope="col">
                  <button
                    disabled={busy || !!changes.length}
                    onClick={() =>
                      setEditor({
                        ...assessment,
                        weight: assessment.weight ?? "",
                      })
                    }
                    aria-label={t("Edit assessment {name}", { name: assessment.title })}
                  >
                    {assessment.title}
                  </button>
                  <small>{t("Max")}{" "}{assessment.maxScore}</small>
                  <small>{t("Weight")}{" "}{assessment.weight ?? "—"}</small>
                </th>
              ))}
              <th scope="col">{t("Average /10")}</th>
            </tr>
          </thead>
          <tbody>
            {visible.map(({ id, status, student, grades, average }) => {
              const readOnly = status !== "ACTIVE" || !!student.archivedAt;
              const scores = new Map(
                grades.map(({ assessmentId, score }) => [assessmentId, score]),
              );
              return (
                <tr key={id}>
                  <th scope="row">
                    {student.fullName}
                    <small>
                      {student.studentCode}
                      {readOnly ? t("· Inactive") : ""}
                    </small>
                  </th>
                  {book.assessments.map((assessment) => {
                    const saved = scores.get(assessment.id) ?? "";
                    const draft = drafts[`${id}:${assessment.id}`];
                    return (
                      <td key={assessment.id}>
                        {readOnly ? (
                          saved || "—"
                        ) : (
                          <input
                            className="gradebook-score"
                            type="text"
                            inputMode="decimal"
                            aria-label={`${student.fullName} (${student.studentCode}) — ${assessment.title}`}
                            aria-invalid={
                              draft
                                ? scoreNumber(draft.value, draft.maxScore) ===
                                  undefined
                                : undefined
                            }
                            placeholder="—"
                            value={draft?.value ?? saved}
                            disabled={busy}
                            onChange={(event) =>
                              changeScore(
                                assessment,
                                id,
                                saved,
                                event.target.value,
                              )
                            }
                          />
                        )}
                      </td>
                    );
                  })}
                  <td className="gradebook-average">
                    {average ?? "—"}
                    {book.assessments.length > 0 && (
                      <small>
                        {grades.length < book.assessments.length &&
                          average !== null &&
                          (t("Provisional ·") + " ")}
                        {grades.length}/{book.assessments.length}{" "}{t("graded")}
                      </small>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {!visible.length && (
          <p>
            {term
              ? t("No students match your search.")
              : t("No students are enrolled in this class.")}
          </p>
        )}
      </div>
    </>
  );
}

function GradebookClasses({ token }: { token: string }) {
  const { errorText, t } = useLocale();
  const [classes, setClasses] = useState<ClassRecord[]>();
  const [classId, setClassId] = useState("");
  const [view, setView] = useState<"grades" | "evaluations">("grades");
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let current = true;
    async function load() {
      try {
        const all: ClassRecord[] = [];
        let page = 1;
        let totalPages: number;
        do {
          const result = await getClasses(token, { page, limit: 100 });
          if (!current) return;
          all.push(...result.items);
          totalPages = result.pagination.totalPages;
          page++;
        } while (page <= totalPages);
        setClasses(all);
        setClassId(all[0]?.id ?? "");
      } catch (failure) {
        if (current) setError(errorMessage(failure));
      }
    }
    void load();
    return () => {
      current = false;
    };
  }, [token, attempt]);

  useUnsavedChangesGuard(dirty, busy, "Gradebook");

  if (error)
    return (
      <div role="alert">
        {errorText(error)}{" "}
        <button
          onClick={() => {
            setError("");
            setAttempt(attempt + 1);
          }}
        >
          {t("Retry")}
        </button>
      </div>
    );
  if (!classes) return <p role="status">{t("Loading classes…")}</p>;
  if (!classes.length) return <p>{t("No active classes available.")}</p>;

  return (
    <div className="gradebook-panel">
      <div className="gradebook-navigation">
        <label className="gradebook-class">
          <span id="gradebook-class-label">{t("Class")}</span>
          <select
            aria-labelledby="gradebook-class-label"
            value={classId}
            disabled={busy}
            onChange={(event) => {
              if (!confirmNavigation()) return;
              setDirty(false);
              setClassId(event.target.value);
            }}
          >
            {classes.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
              </option>
            ))}
          </select>
        </label>
        <div
          className="gradebook-actions gradebook-tabs"
          role="group"
          aria-label={t("Gradebook views")}
        >
          <button
            type="button"
            aria-pressed={view === "grades"}
            disabled={busy}
            onClick={() => {
              if (view === "grades" || !confirmNavigation()) return;
              setDirty(false);
              setView("grades");
            }}
          >
            {t("Academic grades")}
          </button>
          <button
            type="button"
            aria-pressed={view === "evaluations"}
            disabled={busy}
            onClick={() => {
              if (view === "evaluations" || !confirmNavigation()) return;
              setDirty(false);
              setView("evaluations");
            }}
          >
            {t("Evaluations")}
          </button>
        </div>
      </div>
      {view === "grades" ? (
        <ClassGradebook
          key={classId}
          token={token}
          classId={classId}
          onDirty={setDirty}
          busy={busy}
          setBusy={setBusy}
        />
      ) : (
        <ClassEvaluations
          key={classId}
          token={token}
          classId={classId}
          onDirty={setDirty}
          busy={busy}
          setBusy={setBusy}
        />
      )}
    </div>
  );
}

export default function GradesPage() {
  const { token } = useAuth();
  return (
    <section className="gradebook">
      {token && <GradebookClasses key={token} token={token} />}
    </section>
  );
}
