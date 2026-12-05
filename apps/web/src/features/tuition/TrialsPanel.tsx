import { useLocale } from "../../lib/i18n";
import { useCallback, useState } from "react";
import { getClasses } from "../../classes/class-api";
import { getClassSessions } from "../attendance/attendance.api";
import { getEnrollments } from "../enrollments/enrollment.api";
import { addTrial, classTrials, revokeTrial } from "./tuition.api";
import { LoadState, Pagination } from "./tuition-controls";
import {
  currentMonth,
  formatDate,
  useTuitionAction,
  useTuitionQuery,
} from "./tuition-state";

function TrialForm({
  token,
  classId,
  onAdd,
}: {
  token: string;
  classId: string;
  onAdd: (
    enrollmentId: string,
    sessionId: string,
    reason: string,
    override: boolean,
  ) => void;
}) {
  const { t } = useLocale();
  const [month, setMonth] = useState(currentMonth);
  const [enrollmentId, setEnrollmentId] = useState("");
  const [sessionId, setSessionId] = useState("");
  const [studentPage, setStudentPage] = useState(1);
  const [sessionPage, setSessionPage] = useState(1);
  const [dropped, setDropped] = useState(false);
  const students = useTuitionQuery(
    useCallback(
      () =>
        getEnrollments(
          {
            classId,
            page: studentPage,
            status: dropped ? "DROPPED" : "ACTIVE",
          },
          token,
        ),
      [classId, studentPage, dropped, token],
    ),
  );
  const sessions = useTuitionQuery(
    useCallback(async () => {
      if (!month) return undefined;
      const [year, m] = month.split("-").map(Number);
      const next = new Date(
        Date.UTC(year, m, 1) - 7 * 3600000 - 1,
      ).toISOString();
      return getClassSessions(token, classId, {
        page: sessionPage,
        from: `${month}-01T00:00:00+07:00`,
        to: next,
      });
    }, [token, classId, month, sessionPage]),
  );
  return (
    <details className="tuition-card">
      <summary>{t("Assign a free trial")}</summary>
      <form
        className="tuition-form"
        onSubmit={(event) => {
          event.preventDefault();
          const fields = new FormData(event.currentTarget);
          const reason = String(fields.get("reason") ?? "").trim();
          if (enrollmentId && sessionId && reason)
            onAdd(enrollmentId, sessionId, reason, fields.has("override"));
        }}
      >
        <div className="tuition-fields">
          <label>
            {t("Enrollment status")}
            <select
              value={dropped ? "dropped" : "active"}
              onChange={(event) => {
                setDropped(event.target.value === "dropped");
                setStudentPage(1);
                setEnrollmentId("");
              }}
            >
              <option value="active">{t("Active")}</option>
              <option value="dropped">{t("Dropped")}</option>
            </select>
          </label>
          <label>
            {t("Enrolled student")}
            <select
              value={enrollmentId}
              required
              onChange={(event) => setEnrollmentId(event.target.value)}
            >
              <option value="">{t("Select a student")}</option>
              {students.data?.items.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.student.fullName} · {item.student.studentCode}
                </option>
              ))}
            </select>
          </label>
        </div>
        <LoadState
          error={students.error}
          loading={students.loading}
          retry={students.reload}
        />
        <Pagination
          page={studentPage}
          totalPages={students.data?.pagination.totalPages ?? studentPage}
          onPage={(page) => {
            setStudentPage(page);
            setEnrollmentId("");
          }}
        />
        <div className="tuition-fields">
          <label>
            {t("Session month")}
            <input
              type="month"
              value={month}
              onChange={(event) => {
                setMonth(event.target.value);
                setSessionPage(1);
                setSessionId("");
              }}
            />
          </label>
          <label>
            {t("Session")}
            <select
              required
              value={sessionId}
              onChange={(event) => setSessionId(event.target.value)}
            >
              <option value="">{t("Select a session")}</option>
              {sessions.data?.items
                .filter((item) => item.status !== "CANCELLED")
                .map((item) => (
                  <option key={item.id} value={item.id}>
                    {formatDate(item.startsAt)} · {t(item.status.toLowerCase())}
                  </option>
                ))}
            </select>
          </label>
        </div>
        <LoadState
          error={sessions.error}
          loading={sessions.loading}
          retry={sessions.reload}
        />
        <Pagination
          page={sessionPage}
          totalPages={sessions.data?.pagination.totalPages ?? sessionPage}
          onPage={(page) => {
            setSessionPage(page);
            setSessionId("");
          }}
        />
        <label>
          {t("Trial reason")}
          <textarea name="reason" required maxLength={500} />
        </label>
        <label className="tuition-check">
          <input type="checkbox" name="override" /> {" "}{t("Approve an exception to free trial rules")}
        </label>
        <button
          className="tuition-primary"
          disabled={!enrollmentId || !sessionId}
        >
          {t("Assign free trial")}
        </button>
      </form>
    </details>
  );
}

function ClassTrials({
  token,
  classId,
  admin,
}: {
  token: string;
  classId: string;
  admin: boolean;
}) {
  const { errorText, t } = useLocale();
  const trials = useTuitionQuery(
    useCallback(() => classTrials(token, classId), [token, classId]),
  );
  const action = useTuitionAction();
  const [notice, setNotice] = useState("");
  return (
    <fieldset className="tuition-stack" disabled={action.busy}>
      {admin && (
        <TrialForm
          token={token}
          classId={classId}
          onAdd={(enrollmentId, sessionId, reason, override) =>
            void action.run(async () => {
              await addTrial(token, enrollmentId, sessionId, reason, override);
              trials.reload();
              setNotice("Free trial assigned.");
            })
          }
        />
      )}
      {action.error && (
        <p className="tuition-error" role="alert">
          {errorText(action.error)}
        </p>
      )}
      {notice && <p role="status">{t(notice)}</p>}
      <section className="tuition-card" aria-label={t("Class free trials")}>
        <h3>{t("Class free trials")}</h3>
        <LoadState
          error={trials.error}
          loading={trials.loading}
          retry={trials.reload}
        />
        {trials.data?.length === 0 && <p>{t("No free trials for this class.")}</p>}
        {trials.data?.map((trial) => (
          <article className="tuition-line tuition-trial" key={trial.id}>
            <div className="tuition-bar">
              <strong>
                {trial.student.fullName} · {trial.student.studentCode}
              </strong>
              <span
                className="tuition-status"
                data-status={trial.revokedAt ? "VOIDED" : "FINALIZED"}
              >
                {trial.revokedAt ? t("Revoked") : t("Active")}
              </span>
            </div>
            <p>
              {formatDate(trial.session.startsAt)} · {trial.reason}
            </p>
            {trial.isOverride && <p>{t("Exception approved")}</p>}
            {trial.consumed && (
              <p>
                {t("Trial consumed")}
                {trial.lockedByInvoice
                  ? t("· locked by a finalized invoice")
                  : ""}
              </p>
            )}
            {trial.revocationReason && (
              <p>{t("Revocation reason:")}{" "}{trial.revocationReason}</p>
            )}
            {admin && !trial.revokedAt && !trial.lockedByInvoice && (
              <details>
                <summary>{t("Revoke trial")}</summary>
                <form
                  className="tuition-form"
                  onSubmit={(event) => {
                    event.preventDefault();
                    const reason = String(
                      new FormData(event.currentTarget).get("reason") ?? "",
                    ).trim();
                    if (reason)
                      void action.run(async () => {
                        await revokeTrial(token, trial.id, reason);
                        trials.reload();
                        setNotice("Free trial revoked.");
                      });
                  }}
                >
                  <label>
                    {t("Revocation reason")}
                    <textarea name="reason" required maxLength={500} />
                  </label>
                  <button className="tuition-danger">{t("Confirm revocation")}</button>
                </form>
              </details>
            )}
          </article>
        ))}
      </section>
    </fieldset>
  );
}

export default function TrialsPanel({
  token,
  admin,
}: {
  token: string;
  admin: boolean;
}) {
  const { t } = useLocale();
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState("");
  const [classId, setClassId] = useState("");
  const list = useTuitionQuery(
    useCallback(
      () => getClasses(token, { page, search }),
      [token, page, search],
    ),
  );
  return (
    <div className="tuition-stack">
      <section className="tuition-card" aria-label={t("Free trial filters")}>
        <div className="tuition-fields">
          <label>
            {t("Find a class")}
            <input
              value={search}
              maxLength={100}
              onChange={(event) => {
                setSearch(event.target.value);
                setPage(1);
                setClassId("");
              }}
            />
          </label>
          <label>
            {t("Class")}
            <select
              value={classId}
              onChange={(event) => setClassId(event.target.value)}
            >
              <option value="">{t("Select a class")}</option>
              {list.data?.items.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </select>
          </label>
        </div>
        <LoadState
          error={list.error}
          loading={list.loading}
          retry={list.reload}
        />
        <Pagination
          page={page}
          totalPages={list.data?.pagination.totalPages ?? page}
          onPage={(next) => {
            setPage(next);
            setClassId("");
          }}
        />
      </section>
      {classId && (
        <ClassTrials
          key={classId}
          token={token}
          classId={classId}
          admin={admin}
        />
      )}
    </div>
  );
}
