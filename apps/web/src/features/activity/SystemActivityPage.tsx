import { useEffect, useState, type FormEvent } from "react";
import { useAuth } from "../../auth/auth-context";
import { apiClient } from "../../lib/api-client";
import { useLocale } from "../../lib/i18n";
import { actions, activityLabel, entities } from "./activity-labels";
import "../../styles/features/activity/SystemActivity.css";

type Entry = {
  id: string;
  action: string;
  entityType: string;
  entityName: string;
  relatedName: string | null;
  actorName: string;
  occurredAt: string;
  changes: Record<
    string,
    { before: string | null; after: string | null }
  > | null;
};

type Result = { items: Entry[]; hasNext: boolean };
const fields: Record<string, string> = {
  fullName: "Full name",
  studentCode: "Student code",
  archivedAt: "Archived at",
  role: "Role",
  isActive: "Active",
  registrationStatus: "Registration status",
  theme: "Theme",
  language: "Language",
  emailVerifiedAt: "Email verified",
  employeeCode: "Employee code",
  subject: "Subject",
  name: "Name",
  room: "Room",
  teacherId: "Teacher",
  status: "Status",
  classId: "Class",
  startedAt: "Starts",
  endedAt: "Ends",
  dayOfWeek: "Day of week",
  startTime: "Start time",
  endTime: "End time",
  startsAt: "Starts",
  endsAt: "Ends",
  title: "Title",
  maxScore: "Maximum score",
  weight: "Weight",
  score: "Score",
  effectiveMonth: "Effective from",
  amountVnd: "Amount (VND)",
  decision: "Decision",
  kind: "Type",
  billingMonth: "Billing month",
  subtotalVnd: "Subtotal",
  discountAmountVnd: "Discount",
  totalVnd: "Total",
  billableSessionCount: "Billable sessions",
  freeTrialSessionCount: "Free trials",
  lineSubtotalVnd: "Subtotal",
  billingType: "Type",
  revokedAt: "Revoked",
  code: "Code",
  type: "Type",
  value: "Value",
  reversedAt: "Reversed",
};

export default function SystemActivityPage() {
  const { token } = useAuth();
  const { t, locale, errorText } = useLocale();
  const [filters, setFilters] = useState("");
  const [page, setPage] = useState(1);
  const [retry, setRetry] = useState(0);
  const [response, setResponse] = useState<{
    key: string;
    data?: Result;
    error?: string;
  }>();
  const query = new URLSearchParams(filters);
  query.set("page", String(page));
  const request = query.toString();
  const key = request + ":" + retry;
  const current = response?.key === key ? response : undefined;
  const dateTime = new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Asia/Ho_Chi_Minh",
  });

  useEffect(() => {
    if (!token) return;
    const controller = new AbortController();
    void apiClient<Result>("/dashboard/activity?" + request, {
      token,
      signal: controller.signal,
    }).then(
      (data) => {
        if (!controller.signal.aborted) setResponse({ key, data });
      },
      (error: unknown) => {
        if (!controller.signal.aborted)
          setResponse({
            key,
            error:
              error instanceof Error
                ? error.message
                : "Unable to load system activity.",
          });
      },
    );
    return () => controller.abort();
  }, [key, request, token]);

  function apply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const next = new URLSearchParams();
    for (const [name, value] of new FormData(event.currentTarget)) {
      if (typeof value === "string" && value.trim())
        next.set(name, value.trim());
    }
    setPage(1);
    setFilters(next.toString());
    setRetry((value) => value + 1);
  }

  return (
    <section className="system-activity" aria-label={t("System activity")}>
      <form className="system-activity-filters" onSubmit={apply}>
        <label>
          {t("From")}
          <input type="date" name="from" />
        </label>
        <label>
          {t("To")}
          <input type="date" name="to" />
        </label>
        <label>
          {t("Actor")}
          <input name="actor" maxLength={120} />
        </label>
        <label>
          {t("Record type")}
          <select name="entityType">
            <option value="">{t("All")}</option>
            {Object.entries(entities).map(([value, label]) => (
              <option key={value} value={value}>
                {t(label)}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t("Action")}
          <select name="action">
            <option value="">{t("All")}</option>
            {Object.entries(actions).map(([value, label]) => (
              <option key={value} value={value}>
                {t(label)}
              </option>
            ))}
          </select>
        </label>
        <button className="system-activity-apply" type="submit">{t("Apply filters")}</button>
      </form>
      {!current && <p role="status">{t("Loading…")}</p>}
      {current?.error && (
        <p role="alert">
          {errorText(current.error)}{" "}
          <button type="button" onClick={() => setRetry((value) => value + 1)}>
            {t("Retry")}
          </button>
        </p>
      )}
      {current?.data && (
        <>
          {!current.data.items.length && (
            <p>{t("No system activity matches the filters.")}</p>
          )}
          <ul className="system-activity-list">
            {current.data.items.map((item) => (
              <li key={item.id}>
                <div className="system-activity-entry">
                  <strong>
                    <span className="system-activity-tag" data-action={item.action.toUpperCase()}>
                      {activityLabel(item.action, item.entityType, t)}
                    </span>
                    <span className="system-activity-subject">
                      {item.entityName}
                      {item.relatedName && " · " + item.relatedName}
                    </span>
                  </strong>
                  <span>
                    {item.actorName === "System" ? t("System") : item.actorName}
                  </span>
                  <time dateTime={item.occurredAt}>
                    {dateTime.format(new Date(item.occurredAt))}
                  </time>
                </div>
                {item.changes && (
                  <details>
                    <summary>{t("View changes")}</summary>
                    <dl>
                      {Object.entries(item.changes).map(([field, value]) => (
                        <div key={field}>
                          <dt>{t(fields[field] ?? field)}</dt>
                          <dd>
                            {value.before ?? "—"} → {value.after ?? "—"}
                          </dd>
                        </div>
                      ))}
                    </dl>
                  </details>
                )}
              </li>
            ))}
          </ul>
          <nav
            className="system-activity-page"
            aria-label={t("System activity pages")}
          >
            <button
              disabled={page <= 1}
              type="button"
              onClick={() => setPage(page - 1)}
            >
              {t("Previous")}
            </button>
            <span>
              {t("Page")} {page}
            </span>
            <button
              disabled={!current.data.hasNext || page >= 10000}
              type="button"
              onClick={() => setPage(page + 1)}
            >
              {t("Next")}
            </button>
          </nav>
        </>
      )}
    </section>
  );
}
