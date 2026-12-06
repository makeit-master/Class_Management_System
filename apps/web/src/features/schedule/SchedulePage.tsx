import { useLocale } from "../../lib/i18n";
import { useEffect, useMemo, useRef, useState } from "react";
import type { FormEvent } from "react";
import "../../styles/features/schedule/Schedule.css";
import { useAuth } from "../../auth/auth-context";

import { getClasses, type ClassRecord } from "../../classes/class-api";

import {
  getAllCalendarSessions,
  createClassSession,
  updateClassSession,
  cancelClassSession,
  deleteClassSession,
} from "./schedule.api";

import type { CalendarSession } from "./schedule.types";
import type { SessionStatus } from "../attendance/attendance.types";
import RecurringScheduleManager from "./RecurringScheduleManager";

type Lesson = {
  id: string;
  classId: string;
  date: string;
  start: string;
  end: string;
  title: string;
  group: string;
  room: string;
  tone: number;
  status: SessionStatus;
  endDate: string;
};

type View = "Day" | "Week" | "Month";

const dateKey = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

const shift = (d: Date, n: number) =>
  new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);

const monday = (d: Date) => shift(d, -((d.getDay() + 6) % 7));


function vietnamDateTime(value: string | Date): string {
  return new Date(new Date(value).getTime() + 7 * 60 * 60 * 1000).toISOString();
}

function vietnamToday(): Date {
  const date = vietnamDateTime(new Date()).slice(0, 10);
  return new Date(`${date}T12:00:00`);
}

function classTone(id: string): number {
  return Array.from(id).reduce((sum, char) => sum + char.charCodeAt(0), 0) % 3;
}

function toLesson(session: CalendarSession): Lesson {
  const start = vietnamDateTime(session.startsAt);
  const end = vietnamDateTime(session.endsAt);

  return {
    id: session.id,
    classId: session.classId,
    date: start.slice(0, 10),
    start: start.slice(11, 16),
    end: end.slice(11, 16),
    title: session.class.subject || session.class.name,
    group: session.class.name,
    room: session.room ?? session.class.room ?? "Unassigned",
    tone: classTone(session.classId),
    status: session.status,
    endDate: end.slice(0, 10),
  };
}

export default function SchedulePage() {
  const { errorText, t, locale } = useLocale();
  const pretty = (date: Date, options: Intl.DateTimeFormatOptions) => date.toLocaleDateString(locale, options);
  const { token, user, isInitializing } = useAuth();
  const isAdmin = user?.role === "ADMIN";
  const [cursor, setCursor] = useState(vietnamToday);
  const today = vietnamToday();
  const [view, setView] = useState<View>("Week");
  const [listView, setListView] = useState(true);
  const [classes, setClasses] = useState<ClassRecord[]>([]);
  const [classId, setClassId] = useState("");
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<Lesson | null>(null);
  const [creating, setCreating] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [classError, setClassError] = useState("");
  const [notice, setNotice] = useState("");
  const [refreshKey, setRefreshKey] = useState(0);
  const [classRetry, setClassRetry] = useState(0);
  const [managing, setManaging] = useState(false);
  const [editingLesson, setEditingLesson] = useState(false);
  const [sessionError, setSessionError] = useState("");
  const savingRef = useRef(false);
  const dialogRef = useRef<HTMLDivElement>(null);
  const modalOpen = creating || selected !== null;
  function closeModal() {
    if (savingRef.current) return;
    setCreating(false);
    setSelected(null);
    setEditingLesson(false);
    setSessionError("");
  }

  useEffect(() => {
    if (!modalOpen) return;
    const previous = document.activeElement as HTMLElement | null;
    const oldOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    dialogRef.current?.querySelector<HTMLElement>("button")?.focus();
    function keyboard(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        closeModal();
      }
      if (event.key !== "Tab") return;
      const focusable = dialogRef.current?.querySelectorAll<HTMLElement>(
        "button:enabled, input:enabled, select:enabled",
      );
      if (!focusable?.length) {
        event.preventDefault();
        dialogRef.current?.focus();
        return;
      }
      const first = focusable[0],
        last = focusable[focusable.length - 1];
      if (
        event.shiftKey &&
        (document.activeElement === first ||
          document.activeElement === dialogRef.current)
      ) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }
    document.addEventListener("keydown", keyboard);
    return () => {
      document.body.style.overflow = oldOverflow;
      document.removeEventListener("keydown", keyboard);
      previous?.focus();
    };
  }, [modalOpen]);
  const days = useMemo(() => {
    if (view === "Day") return [cursor];
    const start =
      view === "Week"
        ? monday(cursor)
        : monday(new Date(cursor.getFullYear(), cursor.getMonth(), 1));
    return Array.from({ length: view === "Week" ? 7 : 42 }, (_, i) =>
      shift(start, i),
    );
  }, [cursor, view]);
  const from = `${dateKey(days[0])}T00:00:00+07:00`;
  const to = `${dateKey(shift(days[days.length - 1], 1))}T00:00:00+07:00`;
  const calendarRequest = useMemo(
    () => ({ token, from, to, classId, refreshKey }),
    [token, from, to, classId, refreshKey],
  );
  const [calendarResult, setCalendarResult] = useState<{
    request: typeof calendarRequest;
    lessons?: Lesson[];
    error?: string;
  }>();

  useEffect(() => {
    if (!token) return;

    const accessToken = token;
    let cancelled = false;

    async function loadClasses() {
      setClasses([]);
      setClassError("");

      try {
        const items: ClassRecord[] = [];
        let page = 1;
        while (!cancelled) {
          const result = await getClasses(accessToken, { page, limit: 100 });
          items.push(...result.items);
          if (page >= result.pagination.totalPages) break;
          page++;
        }

        if (!cancelled) {
          setClasses(items);
          setClassId((current) =>
            items.some((item) => item.id === current) ? current : "",
          );
        }
      } catch (caught) {
        if (!cancelled) {
          setClassError(
            caught instanceof Error
              ? caught.message
              : "Unable to load classes.",
          );
        }
      }
    }

    void loadClasses();
    return () => {
      cancelled = true;
    };
  }, [token, classRetry]);

  useEffect(() => {
    const { token, from, to, classId } = calendarRequest;
    if (!token) return;

    const controller = new AbortController();

    void getAllCalendarSessions(
      token,
      { from, to, classId: classId || undefined },
      controller.signal,
    )
      .then((sessions) => {
        if (!controller.signal.aborted) {
          setCalendarResult({
            request: calendarRequest,
            lessons: sessions.map(toLesson),
          });
        }
      })
      .catch((caught: unknown) => {
        if (!controller.signal.aborted) {
          setCalendarResult({
            request: calendarRequest,
            error:
              caught instanceof Error
                ? caught.message
                : "Unable to load calendar.",
          });
        }
      });

    return () => controller.abort();
  }, [calendarRequest]);

  const currentCalendar =
    calendarResult?.request === calendarRequest ? calendarResult : undefined;
  const loadError = currentCalendar?.error ?? "";
  const calendarLoading =
    isInitializing || (Boolean(token) && !currentCalendar);
  const search = query.trim().toLowerCase();
  const visible =
    token && !calendarLoading
      ? (currentCalendar?.lessons ?? []).filter(
          (lesson) =>
            (!classId || lesson.classId === classId) &&
            days.some((day) => dateKey(day) === lesson.date) &&
            `${lesson.title} ${lesson.group} ${lesson.room}`
              .toLowerCase()
              .includes(search),
        )
      : [];
  const firstHour = Math.min(
    7,
    ...visible.map((lesson) => Number(lesson.start.slice(0, 2))),
  );
  const lastHour = Math.max(
    17,
    ...visible.map((lesson) => Number(lesson.start.slice(0, 2))),
  );
  const hours = Array.from(
    { length: lastHour - firstHour + 1 },
    (_, index) => firstHour + index,
  );
  function navigate(direction: number) {
    setCursor((d) =>
      view === "Month"
        ? new Date(d.getFullYear(), d.getMonth() + direction, 1)
        : shift(d, direction * (view === "Week" ? 7 : 1)),
    );
  }
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!token || !isAdmin || savingRef.current) return;

    const data = new FormData(event.currentTarget);
    const value = (key: string) => String(data.get(key) ?? "").trim();
    const lessonClassId = value("classId");
    const date = value("date");
    const start = value("start");
    const end = value("end");
    setError("");

    if (
      !classes.some((item) => item.id === lessonClassId) ||
      !date ||
      !start ||
      !end
    ) {
      setError("Choose a class and complete the date and time fields.");
      return;
    }
    if (end <= start) {
      setError("End time must be after start time.");
      return;
    }

    savingRef.current = true;
    setSubmitting(true);
    dialogRef.current?.focus();

    try {
      await createClassSession(token, lessonClassId, {
        startsAt: `${date}T${start}:00+07:00`,
        endsAt: `${date}T${end}:00+07:00`,
      });
      setCursor(new Date(`${date}T12:00:00`));
      setClassId("");
      setQuery("");
      setCreating(false);
      setNotice("Lesson created successfully.");
      setRefreshKey((previous) => previous + 1);
    } catch (caught) {
      setError(
        caught instanceof Error ? caught.message : "Unable to create lesson.",
      );
    } finally {
      savingRef.current = false;
      setSubmitting(false);
    }
  }

  async function modifySelected(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (
      !token ||
      !isAdmin ||
      !selected ||
      selected.status !== "SCHEDULED" ||
      savingRef.current
    )
      return;

    const data = new FormData(event.currentTarget);

    const date = String(data.get("date"));
    const endDate = String(data.get("endDate"));
    const start = String(data.get("start"));
    const end = String(data.get("end"));

    const startsAt = `${date}T${start}:00+07:00`;
    const endsAt = `${endDate}T${end}:00+07:00`;

    if (Date.parse(startsAt) >= Date.parse(endsAt)) {
      setSessionError("End time must be after start time.");
      return;
    }

    savingRef.current = true;
    setSubmitting(true);
    setSessionError("");

    try {
      await updateClassSession(token, selected.id, {
        startsAt,
        endsAt,
      });

      setCursor(new Date(`${date}T12:00:00`));
      setSelected(null);
      setEditingLesson(false);
      setNotice("Lesson updated successfully.");
      setRefreshKey((n) => n + 1);
    } catch (caught) {
      setSessionError(
        caught instanceof Error ? caught.message : "Unable to update lesson.",
      );
    } finally {
      savingRef.current = false;
      setSubmitting(false);
    }
  }

  async function cancelSelected() {
    if (
      !token ||
      !isAdmin ||
      !selected ||
      selected.status !== "SCHEDULED" ||
      savingRef.current
    )
      return;

    if (!window.confirm(t("Cancel this lesson?"))) return;

    savingRef.current = true;
    setSubmitting(true);
    setSessionError("");

    try {
      await cancelClassSession(token, selected.id);

      setSelected(null);
      setEditingLesson(false);
      setNotice("Lesson cancelled successfully.");
      setRefreshKey((n) => n + 1);
    } catch (caught) {
      setSessionError(
        caught instanceof Error ? caught.message : "Unable to cancel lesson.",
      );
    } finally {
      savingRef.current = false;
      setSubmitting(false);
    }
  }

  async function deleteSelected() {
    if (
      !token ||
      !isAdmin ||
      !selected ||
      selected.status === "COMPLETED" ||
      savingRef.current
    )
      return;

    if (
      !window.confirm(
        "Permanently delete this lesson? This cannot be undone. " +
          "If its recurring schedule is still active, " +
          "the lesson may be generated again.",
      )
    )
      return;

    savingRef.current = true;
    setSubmitting(true);
    setSessionError("");

    try {
      await deleteClassSession(token, selected.id);

      setSelected(null);
      setEditingLesson(false);
      setNotice("Lesson deleted successfully.");
      setRefreshKey((n) => n + 1);
    } catch (caught) {
      setSessionError(
        caught instanceof Error ? caught.message : "Unable to delete lesson.",
      );
    } finally {
      savingRef.current = false;
      setSubmitting(false);
    }
  }

  function openLesson(lesson: Lesson) {
    setEditingLesson(false);
    setSessionError("");
    setSelected(lesson);
  }

  function lessonButton(l: Lesson) {
    return (
      <button
        key={l.id}
        className={`sc-lesson sc-tone-${l.tone}`}
        onClick={() => openLesson(l)}
      >
        <span className="sc-time">
          {l.start} – {l.end}
        </span>
        <strong>{l.title}</strong>
        <span>{l.group}</span>
        <span className="sc-room">↳ {l.room}</span>
        <span
          className={`sc-session-status sc-session-${l.status.toLowerCase()}`}
        >
          {t(l.status)}
        </span>
      </button>
    );
  }
  return (
    <section className="sc-page" aria-label={t("Teaching schedule")}>
      <div className="sc-calendar">
        <div className="sc-toolbar">
          <div className="sc-period">
            <button aria-label={t("Previous period")} onClick={() => navigate(-1)}>
              ‹
            </button>
            <h2>
              {view === "Week"
                ? [days[0], days[6]]
                    .map((day) => pretty(day, { day: "numeric", month: "short" }))
                    .join(" – ")
                : pretty(cursor, {
                    month: "long",
                    ...(view === "Day" && { day: "numeric" }),
                    year: "numeric",
                  })}
            </h2>
            <button aria-label={t("Next period")} onClick={() => navigate(1)}>
              ›
            </button>
            <button onClick={() => setCursor(vietnamToday())}>{t("Today")}</button>
          </div>
          <div className="sc-tabs" role="group" aria-label={t("Calendar view")}>
            {(["Day", "Week", "Month"] as View[]).map((v) => (
              <button
                key={v}
                aria-pressed={view === v}
                onClick={() => setView(v)}
              >
                {t(v)}
              </button>
            ))}
          </div>
        </div>
        <div className="sc-filters">
          <label>
            <span className="sc-sr">{t("Search lessons")}</span>
            <input
              type="search"
              placeholder={t("Search lessons, rooms…")}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
          <label>
            <span className="sc-sr">{t("Filter class")}</span>
            <select
              value={classId}
              onChange={(event) => setClassId(event.target.value)}
            >
              <option value="">{t("All classes")}</option>
              {classes.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </select>
          </label>
          {!calendarLoading && token && !loadError && (
            <span>{visible.length}{" "}{t("lessons in view")}</span>
          )}
          <div className="sc-filter-actions">
            <button
              className="sc-secondary"
              type="button"
              aria-pressed={listView}
              onClick={() => setListView(!listView)}
            >
              {t("List view")}
            </button>
            {token && isAdmin && (
              <button
                className="sc-primary"
                disabled={classes.length === 0}
                onClick={() => {
                  setCreating(true);
                  setError("");
                  setNotice("");
                }}
              >
                {t("＋ Add lesson")}
              </button>
            )}
            {token && isAdmin && (
              <button
                className="sc-secondary"
                disabled={classes.length === 0}
                onClick={() => setManaging(true)}
              >
                {t("Manage schedules")}
              </button>
            )}
          </div>
        </div>
        {calendarLoading && (
          <p className="sc-empty" role="status">
            {t("Loading calendar…")}
          </p>
        )}
        {!isInitializing && !token && (
          <p className="sc-empty" role="status">
            {t("Sign in to view the calendar.")}
          </p>
        )}
        {token && loadError && (
          <div className="sc-error" role="alert">
            <p>{errorText(loadError)}</p>
            <button
              className="sc-primary"
              onClick={() => setRefreshKey((key) => key + 1)}
            >
              {t("Retry calendar")}
            </button>
          </div>
        )}
        {token && classError && (
          <div className="sc-error" role="alert">
            <p>{errorText(classError)}</p>
            <button
              className="sc-primary"
              onClick={() => setClassRetry((key) => key + 1)}
            >
              {t("Retry classes")}
            </button>
          </div>
        )}
        <div className="sc-calendar-scroll">
          {listView ? (
            <div className="sc-agenda" aria-label={t("List view")}>
              {days.map((day) => {
                const key = dateKey(day);
                const entries = visible
                  .filter((lesson) => lesson.date === key)
                  .sort((a, b) => a.start.localeCompare(b.start));
                if (!entries.length) return null;
                return (
                  <section key={key}>
                    <h3>{pretty(day, { weekday: "long", day: "numeric", month: "numeric" })}</h3>
                    <div className="sc-agenda-lessons">
                      {entries.map((lesson) => (
                        <div className="sc-agenda-entry" key={lesson.id}>
                          <div>
                            <strong>{lesson.title}</strong>
                            <p>{lesson.start}–{lesson.end} · {lesson.group} · {lesson.room}</p>
                            <span className={`sc-session-status sc-session-${lesson.status.toLowerCase()}`}>
                              {t(lesson.status)}
                            </span>
                          </div>
                          <button
                            className="sc-secondary directory-row-action"
                            type="button"
                            onClick={() => openLesson(lesson)}
                          >
                            {t("Session details")}
                          </button>
                        </div>
                      ))}
                    </div>
                  </section>
                );
              })}
            </div>
          ) : view !== "Month" ? (
            <div
              className={`time-grid ${view.toLowerCase()}`}
              aria-label={t("{view} calendar", { view: t(view) })}
            >
              <span className="time-hour">{t("Time")}</span>
              {days.map((day) => (
                <div className="sc-day-label" key={dateKey(day)}>
                  <span>{pretty(day, { weekday: "short" })}</span>
                  <button
                    className={
                      dateKey(day) === dateKey(today) ? "sc-today" : ""
                    }
                    aria-label={t("View {date}", { date: pretty(day, { dateStyle: "full" }) })}
                    onClick={() => {
                      setCursor(day);
                      setView("Day");
                    }}
                  >
                    {day.getDate()}
                  </button>
                </div>
              ))}
              {hours.map((hour) => (
                <div className="time-row" key={hour}>
                  <span className="time-hour">
                    {String(hour).padStart(2, "0")}:00
                  </span>
                  {days.map((day) => (
                    <div className="time-slot" key={dateKey(day)}>
                      {visible
                        .filter(
                          (lesson) =>
                            lesson.date === dateKey(day) &&
                            Number(lesson.start.slice(0, 2)) === hour,
                        )
                        .sort((a, b) => a.start.localeCompare(b.start))
                        .map(lessonButton)}
                    </div>
                  ))}
                </div>
              ))}
            </div>
          ) : (
            <div
              className={`sc-grid sc-${view.toLowerCase()}`}
              aria-label={t("{view} calendar", { view: t(view) })}
            >
              {days.map((day) => {
                const key = dateKey(day);
                const entries = visible
                  .filter((l) => l.date === key)
                  .sort((a, b) => a.start.localeCompare(b.start));
                return (
                  <div
                    key={key}
                    className={`sc-day-cell ${day.getMonth() !== cursor.getMonth() ? "sc-outside" : ""}`}
                  >
                    <div className="sc-day-label">
                      <span>{pretty(day, { weekday: "short" })}</span>
                      <button
                        className={key === dateKey(today) ? "sc-today" : ""}
                        aria-label={t("View {date}", { date: pretty(day, { dateStyle: "full" }) })}
                        onClick={() => {
                          setCursor(day);
                          setView("Day");
                        }}
                      >
                        {day.getDate()}
                      </button>
                    </div>
                    <div className="sc-day-lessons">
                      {entries.map(lessonButton)}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
        {token && !calendarLoading && !loadError && visible.length === 0 && (
          <p className="sc-empty" role="status">
            {t("No lessons match this period or your filters.")}
          </p>
        )}
        <footer className="sc-legend">
          {classes.map((item) => (
            <span key={item.id}>
              <i className={`sc-dot sc-dot-${classTone(item.id)}`} />
              {item.name}
            </span>
          ))}
        </footer>
      </div>
      <p className="sc-status" role="status">
        {t(notice)}
      </p>
      {(creating || selected) && (
        <div className="sc-overlay" onClick={closeModal}>
          <div
            ref={dialogRef}
            className="sc-modal"
            role="dialog"
            tabIndex={-1}
            aria-modal="true"
            aria-labelledby="sc-modal-title"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              className="sc-close"
              aria-label={t("Close dialog")}
              disabled={submitting}
              onClick={closeModal}
            >
              ×
            </button>
            <h2 id="sc-modal-title">
              {creating ? t("Add a lesson") : selected?.title}
            </h2>
            {creating ? (
              <form onSubmit={save}>
                <label>
                  {t("Class")}
                  <select
                    name="classId"
                    required
                    defaultValue={classId}
                    disabled={submitting}
                  >
                    <option value="" disabled>
                      {t("Choose a class")}
                    </option>
                    {classes.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  {t("Date")}
                  <input
                    name="date"
                    disabled={submitting}
                    type="date"
                    required
                    defaultValue={dateKey(cursor)}
                  />
                </label>
                <div className="sc-form-row">
                  <label>
                    {t("Start")}
                    <input
                      name="start"
                      disabled={submitting}
                      type="time"
                      required
                      defaultValue="08:00"
                    />
                  </label>
                  <label>
                    {t("End")}
                    <input
                      name="end"
                      disabled={submitting}
                      type="time"
                      required
                      defaultValue="09:30"
                    />
                  </label>
                </div>
                {error && (
                  <p role="alert" className="sc-error">
                    {errorText(error)}
                  </p>
                )}
                <button
                  className="sc-primary"
                  type="submit"
                  disabled={submitting || !token || !isAdmin}
                >
                  {submitting ? t("Creating…") : t("Add lesson")}
                </button>
              </form>
            ) : (
              selected && (
                <>
                  <p className="sc-detail-class">{selected.group}</p>
                  <dl>
                    <dt>{t("Date")}</dt>
                    <dd>
                      {pretty(new Date(`${selected.date}T12:00:00`), {
                        dateStyle: "full",
                      })}
                    </dd>
                    <dt>{t("Time")}</dt>
                    <dd>
                      {selected.start} – {selected.end}
                    </dd>
                    <dt>{t("Location")}</dt>
                    <dd>{selected.room}</dd>
                    <dt>{t("Status")}</dt>
                    <dd>{t(selected.status)}</dd>
                  </dl>

                  {isAdmin && selected.status === "SCHEDULED" && (
                    <section className="sc-manager-section">
                      {editingLesson ? (
                        <form onSubmit={modifySelected}>
                          <div className="sc-form-row">
                            <label>
                              {t("Start date")}
                              <input
                                type="date"
                                name="date"
                                required
                                defaultValue={selected.date}
                                disabled={submitting}
                              />
                            </label>

                            <label>
                              {t("End date")}
                              <input
                                type="date"
                                name="endDate"
                                required
                                defaultValue={selected.endDate}
                                disabled={submitting}
                              />
                            </label>
                          </div>

                          <div className="sc-form-row">
                            <label>
                              {t("Start time")}
                              <input
                                name="start"
                                type="time"
                                required
                                defaultValue={selected.start}
                                disabled={submitting}
                              />
                            </label>

                            <label>
                              {t("End time")}
                              <input
                                name="end"
                                type="time"
                                required
                                defaultValue={selected.end}
                                disabled={submitting}
                              />
                            </label>
                          </div>

                          <div className="sc-manager-actions">
                            <button
                              className="sc-primary"
                              type="submit"
                              disabled={submitting}
                            >
                              {t("Save changes")}
                            </button>

                            <button
                              type="button"
                              className="sc-secondary"
                              disabled={submitting}
                              onClick={() => setEditingLesson(false)}
                            >
                              {t("Back")}
                            </button>
                          </div>
                        </form>
                      ) : (
                        <div className="sc-manager-actions">
                          <button
                            className="sc-secondary"
                            disabled={submitting}
                            onClick={() => {
                              setSessionError("");
                              setEditingLesson(true);
                            }}
                          >
                            {t("Edit lesson")}
                          </button>

                          <button
                            className="sc-danger"
                            disabled={submitting}
                            onClick={() => void cancelSelected()}
                          >
                            {t("Cancel lesson")}
                          </button>
                        </div>
                      )}
                    </section>
                  )}
                  {sessionError && (
                    <p role="alert" className="sc-error">
                      {errorText(sessionError)}
                    </p>
                  )}

                  {isAdmin &&
                    selected.status !== "COMPLETED" &&
                    !editingLesson && (
                      <div className="sc-manager-actions">
                        <button
                          className="sc-danger"
                          disabled={submitting}
                          onClick={() => void deleteSelected()}
                        >
                          {t("Delete lesson")}
                        </button>
                      </div>
                    )}

                  <button
                    className="sc-primary"
                    onClick={() => {
                      setCursor(new Date(`${selected.date}T12:00:00`));
                      setView("Day");
                      setSelected(null);
                    }}
                    disabled={submitting}
                  >
                    {t("View day")}
                  </button>
                </>
              )
            )}
          </div>
        </div>
      )}
      {managing && token && isAdmin && (
        <RecurringScheduleManager
          token={token}
          classes={classes}
          initialClassId={classId}
          onClose={() => setManaging(false)}
          onGenerated={() => {
            setRefreshKey((previous) => previous + 1);
          }}
        />
      )}
    </section>
  );
}
