import { useEffect, useState, type FormEvent } from "react";
import { useAuth } from "../../auth/auth-context";
import { getClasses, type ClassRecord } from "../../classes/class-api";
import { confirmNavigation, useUnsavedChangesGuard } from "../../lib/unsaved-changes";
import {
  deleteAssessment,
  getGradebook,
  saveAssessment,
  saveGrades,
  type Assessment,
  type Gradebook,
  type GradeEdit,
} from "./gradebook.api";
import "./Grades.css";

type Draft = Omit<GradeEdit, "score"> & { value: string; maxScore: string };
type ColumnForm = { id?: string; title: string; maxScore: string };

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

  function submitGrades() {
    if (!book || hasInvalidScore || !changes.length) return;
    void perform(async () => {
      const saved = await saveGrades(
        token,
        classId,
        changes.map(({ enrollmentId, assessmentId, value }) => ({
          enrollmentId,
          assessmentId,
          score: Number(value),
        })),
      );
      const byEnrollment = new Map<string, typeof saved>();
      for (const grade of saved) {
        const group = byEnrollment.get(grade.enrollmentId);
        if (group) group.push(grade);
        else byEnrollment.set(grade.enrollmentId, [grade]);
      }
      setBook({
        ...book,
        enrollments: book.enrollments.map((enrollment) => {
          const updates = byEnrollment.get(enrollment.id);
          if (!updates) return enrollment;
          const updatedIds = new Set(
            updates.map(({ assessmentId }) => assessmentId),
          );
          return {
            ...enrollment,
            grades: [
              ...enrollment.grades.filter(
                ({ assessmentId }) => !updatedIds.has(assessmentId),
              ),
              ...updates,
            ],
          };
        }),
      });
      setDrafts({});
      onDirty(false);
      setNotice("Grades saved.");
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
    const title = editor.title.trim();
    const original = book.assessments.find(({ id }) => id === editor.id);
    const fields = {
      ...(original?.title !== title && { title }),
      ...(Number(original?.maxScore) !== maxScore && { maxScore }),
    };
    if (!Object.keys(fields).length) {
      setEditor(undefined);
      return;
    }
    void perform(async () => {
      const assessment = await saveAssessment(token, classId, editor.id, fields);
      setBook({
        ...book,
        assessments: editor.id
          ? book.assessments.map((column) =>
              column.id === assessment.id ? assessment : column,
            )
          : [...book.assessments, assessment],
      });
      setEditor(undefined);
      setNotice("Assessment saved.");
    });
  }

  function removeColumn(assessment: Assessment) {
    if (
      !book ||
      changes.length ||
      !window.confirm(`Delete assessment “${assessment.title}”?`)
    )
      return;
    void perform(async () => {
      await deleteAssessment(token, classId, assessment.id);
      setBook({
        ...book,
        assessments: book.assessments.filter(({ id }) => id !== assessment.id),
      });
      setEditor(undefined);
      setNotice("Assessment deleted.");
    });
  }

  if (!book)
    return error ? (
      <div role="alert">
        {error}{" "}
        <button
          onClick={() => {
            setError("");
            setAttempt(attempt + 1);
          }}
        >
          Retry
        </button>
      </div>
    ) : (
      <p role="status">Loading gradebook…</p>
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
          Find a student{" "}
          <input
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </label>
        <div className="gradebook-actions">
          <button
            disabled={busy || !!changes.length}
            onClick={() => setEditor({ title: "", maxScore: "100" })}
          >
            Add assessment
          </button>
          <button
            disabled={busy || !changes.length}
            onClick={() => {
              setDrafts({});
              onDirty(false);
              setError("");
            }}
          >
            Discard edits
          </button>
          <button
            className="gradebook-primary"
            disabled={busy || !changes.length || hasInvalidScore}
            onClick={submitGrades}
          >
            Save grades{changes.length ? ` (${changes.length})` : ""}
          </button>
        </div>
      </div>

      {error && (
        <p className="gradebook-error" role="alert">
          {error}
        </p>
      )}
      {notice && <p role="status">{notice}</p>}
      {changes.length > 0 && <p role="status">Unsaved grade changes</p>}
      {hasInvalidScore && (
        <p className="gradebook-error">
          Use a score from 0 to the column maximum, with up to two decimal
          places. To undo a cleared score, discard edits or re-enter the score.
        </p>
      )}

      {editor && (
        <form className="gradebook-editor" onSubmit={submitAssessment}>
          <label>
            Assessment title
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
            Maximum score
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
          <button type="submit" disabled={busy || !!changes.length}>
            Save assessment
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => setEditor(undefined)}
          >
            Cancel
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
              Delete assessment
            </button>
          )}
        </form>
      )}

      {!book.assessments.length && (
        <p>Add an assessment to start entering grades.</p>
      )}
      <div
        className="gradebook-table"
        tabIndex={0}
        aria-label="Gradebook table"
        role="region"
      >
        <table>
          <thead>
            <tr>
              <th scope="col">Student</th>
              {book.assessments.map((assessment) => (
                <th key={assessment.id} scope="col">
                  <button
                    disabled={busy || !!changes.length}
                    onClick={() => setEditor(assessment)}
                    aria-label={`Edit assessment ${assessment.title}`}
                  >
                    {assessment.title}
                  </button>
                  <small>Max {assessment.maxScore}</small>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {visible.map(({ id, status, student, grades }) => {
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
                      {readOnly ? " · Inactive" : ""}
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
                </tr>
              );
            })}
          </tbody>
        </table>
        {!visible.length && (
          <p>
            {term
              ? "No students match your search."
              : "No students are enrolled in this class."}
          </p>
        )}
      </div>
    </>
  );
}

function GradebookClasses({ token }: { token: string }) {
  const [classes, setClasses] = useState<ClassRecord[]>();
  const [classId, setClassId] = useState("");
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
        {error}{" "}
        <button
          onClick={() => {
            setError("");
            setAttempt(attempt + 1);
          }}
        >
          Retry
        </button>
      </div>
    );
  if (!classes) return <p role="status">Loading classes…</p>;
  if (!classes.length) return <p>No active classes available.</p>;

  return (
    <>
      <label className="gradebook-class">
        <span id="gradebook-class-label">Class</span>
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
      <ClassGradebook
        key={classId}
        token={token}
        classId={classId}
        onDirty={setDirty}
        busy={busy}
        setBusy={setBusy}
      />
    </>
  );
}

export default function GradesPage() {
  const { token } = useAuth();
  return (
    <section className="gradebook">
      <h2>Gradebook</h2>
      {token && <GradebookClasses key={token} token={token} />}
    </section>
  );
}
