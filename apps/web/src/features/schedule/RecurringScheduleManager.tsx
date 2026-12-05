import { useLocale } from "../../lib/i18n";
import { useEffect, useMemo, useRef, useState } from "react";
import type { FormEvent } from "react";
import type { ClassRecord } from "../../classes/class-api";

import {
  getClassSchedules,
  createSchedule,
  updateSchedule,
  deleteSchedule,
  generateSessions,
  updateScheduleStatus,
} from "./schedule.api";

import type {
  RecurringSchedule,
  GenerationResult,
  SchedulePayload,
} from "./schedule.types";

const WEEKDAYS = [
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
  "Sunday",
];

type Props = {
  token: string;
  classes: ClassRecord[];
  initialClassId: string;
  onClose: () => void;
  onGenerated: () => void;
};

export default function RecurringScheduleManager({
  token,
  classes,
  initialClassId,
  onClose,
  onGenerated,
}: Props) {
  const { errorText, t } = useLocale();
  const dialog = useRef<HTMLDialogElement>(null);
  const busyRef = useRef(false);

  const [classId, setClassId] = useState(
    initialClassId || classes[0]?.id || "",
  );

  const [editing, setEditing] = useState<RecurringSchedule | null>(null);

  const [formKey, setFormKey] = useState(0);
  const [refreshKey, setRefreshKey] = useState(0);
  const [busy, setBusy] = useState(false);

  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");

  const [preview, setPreview] = useState<GenerationResult | null>(null);
  const request = useMemo(
    () => ({ token, classId, refreshKey }),
    [token, classId, refreshKey],
  );
  const [result, setResult] = useState<{
    request: typeof request;
    items?: RecurringSchedule[];
    error?: string;
  }>();
  const current = result?.request === request ? result : undefined;
  const schedules = current?.items ?? [];
  const loadError = current?.error ?? "";
  const loading = Boolean(classId) && !current;

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();

    return () => element?.close();
  }, []);

  useEffect(() => {
    const { token, classId } = request;
    if (!classId) return;

    const controller = new AbortController();

    void getClassSchedules(token, classId, controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) {
          setResult({ request, items: data.items });
        }
      })
      .catch((caught: unknown) => {
        if (!controller.signal.aborted) {
          setResult({
            request,
            error:
              caught instanceof Error
                ? caught.message
                : "Unable to load schedules.",
          });
        }
      });

    return () => controller.abort();
  }, [request]);

  function resetForm() {
    setEditing(null);
    setFormKey((previous) => previous + 1);
  }

  function close() {
    if (!busyRef.current) onClose();
  }

  async function run(action: () => Promise<void>) {
    if (busyRef.current) return;

    busyRef.current = true;
    setBusy(true);
    setError("");
    setNotice("");

    try {
      await action();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Operation failed.");
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  async function saveSchedule(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    const data = new FormData(event.currentTarget);

    const payload: SchedulePayload = {
      dayOfWeek: Number(data.get("dayOfWeek")),
      startTime: String(data.get("startTime") ?? ""),
      endTime: String(data.get("endTime") ?? ""),
      room: String(data.get("room") ?? "").trim() || null,
    };

    if (!classId || payload.startTime >= payload.endTime) {
      setError("End time must be after start time.");
      return;
    }

    await run(async () => {
      setPreview(null);

      if (editing) {
        await updateSchedule(token, editing.id, payload);
      } else {
        await createSchedule(token, classId, payload);
      }

      setNotice(editing ? "Schedule updated." : "Schedule created.");
      resetForm();
      setRefreshKey((previous) => previous + 1);
    });
  }

  async function removeSchedule(item: RecurringSchedule) {
    if (busyRef.current) return;

    if (!window.confirm(t("Delete this recurring schedule?"))) {
      return;
    }

    await run(async () => {
      setPreview(null);
      await deleteSchedule(token, item.id);
      setNotice("Schedule deleted.");
      resetForm();
      setRefreshKey((previous) => previous + 1);
    });
  }

  async function toggleScheduleStatus(item: RecurringSchedule) {
    if (busyRef.current || loading) return;

    const nextStatus = !item.isActive;

    const message = nextStatus
      ? "Reactivate this schedule?"
      : "Deactivate this schedule? Existing sessions will be preserved.";

    if (!window.confirm(t(message))) return;

    await run(async () => {
      setPreview(null);

      await updateScheduleStatus(token, item.id, nextStatus);

      setNotice(
        nextStatus
          ? "Schedule reactivated successfully."
          : "Schedule deactivated successfully.",
      );

      resetForm();
      setRefreshKey((n) => n + 1);
    });
  }

  async function generate(dryRun: boolean) {
    if (!classId || !from || !to || from > to) {
      setError("Choose a valid date range.");
      return;
    }

    const days = (Date.parse(to) - Date.parse(from)) / 86_400_000 + 1;

    if (days > 45) {
      setError("Maximum generation range is 45 days.");
      return;
    }

    if (
      !dryRun &&
      (!preview ||
        !preview.dryRun ||
        preview.classId !== classId ||
        preview.from !== from ||
        preview.to !== to ||
        preview.summary.conflicts > 0 ||
        preview.summary.toCreate === 0)
    ) {
      return;
    }

    if (!dryRun && !window.confirm(t("Generate sessions for this date range?")))
      return;

    await run(async () => {
      setPreview(null);

      const result = await generateSessions(token, classId, {
        from,
        to,
        dryRun,
      });

      setPreview(result);

      if (!dryRun) {
        setNotice(t("{count} session(s) created.", { count: result.created }));
        onGenerated();
      }
    });
  }

  const unavailable = busy || loading || Boolean(loadError);

  return (
    <dialog
      ref={dialog}
      className="sc-modal sc-manager"
      aria-labelledby="sc-manager-title"
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
    >
      <button
        className="sc-close"
        aria-label={t("Close schedule manager")}
        disabled={busy}
        onClick={close}
      >
        ×
      </button>

      <h2 id="sc-manager-title">{t("Manage recurring schedules")}</h2>

      <label>
        {t("Class")}
        <select
          value={classId}
          disabled={busy}
          onChange={(event) => {
            setClassId(event.target.value);
            setPreview(null);
            setError("");
            setNotice("");
            resetForm();
          }}
        >
          {classes.map((item) => (
            <option key={item.id} value={item.id}>
              {item.name}
            </option>
          ))}
        </select>
      </label>

      <section className="sc-manager-section">
        <h3>{t("Recurring schedules")}</h3>

        {loading && <p role="status">{t("Loading schedules...")}</p>}

        {loadError && (
          <>
            <p className="sc-error" role="alert">
              {errorText(loadError)}
            </p>
            <button
              className="sc-secondary"
              onClick={() => setRefreshKey((n) => n + 1)}
            >
              {t("Retry")}
            </button>
          </>
        )}

        {!loading && !loadError && schedules.length === 0 && (
          <p className="sc-empty">{t("No recurring schedules.")}</p>
        )}

        {schedules.map((item) => (
          <div className="sc-manager-item" key={item.id}>
            <div>
              <strong>{t(WEEKDAYS[item.dayOfWeek - 1])}</strong>
              <p>
                {item.startTime} – {item.endTime}
              </p>
              <span
                className={`sc-lifecycle ${
                  item.isActive ? "sc-active" : "sc-inactive"
                }`}
              >
                {item.isActive ? t("Active") : t("Inactive")}
              </span>
              <small>{item.room ?? t("Default class room")}</small>
            </div>

            <div className="sc-manager-actions">
              <button
                className="sc-secondary"
                disabled={unavailable}
                onClick={() => {
                  setEditing(item);
                  setFormKey((n) => n + 1);
                  setError("");
                }}
              >
                {t("Edit")}
              </button>

              <button
                className="sc-secondary"
                disabled={unavailable}
                onClick={() => void toggleScheduleStatus(item)}
              >
                {item.isActive ? t("Deactivate") : t("Reactivate")}
              </button>

              <button
                className="sc-danger"
                disabled={unavailable}
                onClick={() => void removeSchedule(item)}
              >
                {t("Delete")}
              </button>
            </div>
          </div>
        ))}
      </section>

      <section className="sc-manager-section">
        <h3>{editing ? t("Edit schedule") : t("Add schedule")}</h3>

        <form key={formKey} onSubmit={saveSchedule}>
          <label>
            {t("Day of week")}
            <select
              name="dayOfWeek"
              defaultValue={editing?.dayOfWeek ?? 1}
              disabled={unavailable}
            >
              {WEEKDAYS.map((day, index) => (
                <option key={day} value={index + 1}>
                  {t(day)}
                </option>
              ))}
            </select>
          </label>

          <div className="sc-form-row">
            <label>
              {t("Start time")}
              <input
                type="time"
                name="startTime"
                defaultValue={editing?.startTime ?? "18:00"}
                required
                disabled={unavailable}
              />
            </label>

            <label>
              {t("End time")}
              <input
                type="time"
                name="endTime"
                defaultValue={editing?.endTime ?? "19:30"}
                required
                disabled={unavailable}
              />
            </label>
          </div>

          <label>
            {t("Room (optional)")}
            <input
              name="room"
              maxLength={80}
              placeholder={t("Use default class room")}
              defaultValue={editing?.room ?? ""}
              disabled={unavailable}
            />
          </label>

          <div className="sc-manager-actions">
            <button
              type="submit"
              className="sc-primary"
              disabled={unavailable || !classId}
            >
              {editing ? t("Save changes") : t("Add schedule")}
            </button>

            {editing && (
              <button
                type="button"
                className="sc-secondary"
                disabled={busy}
                onClick={resetForm}
              >
                {t("Cancel")}
              </button>
            )}
          </div>
        </form>
      </section>

      <section className="sc-manager-section">
        <h3>{t("Generate sessions")}</h3>

        <div className="sc-form-row">
          <label>
            {t("From")}
            <input
              type="date"
              value={from}
              disabled={busy}
              onChange={(event) => {
                setFrom(event.target.value);
                setPreview(null);
              }}
            />
          </label>

          <label>
            {t("To")}
            <input
              type="date"
              value={to}
              min={from || undefined}
              disabled={busy}
              onChange={(event) => {
                setTo(event.target.value);
                setPreview(null);
              }}
            />
          </label>
        </div>

        <div className="sc-manager-actions">
          <button
            className="sc-secondary"
            disabled={
              unavailable ||
              !from ||
              !to ||
              !schedules.some((item) => item.isActive)
            }
            onClick={() => void generate(true)}
          >
            {t("Preview")}
          </button>

          <button
            className="sc-primary"
            disabled={
              unavailable ||
              !preview ||
              !preview.dryRun ||
              preview.summary.conflicts > 0 ||
              preview.summary.toCreate === 0
            }
            onClick={() => void generate(false)}
          >
            {t("Generate sessions")}
          </button>
        </div>

        {preview && (
          <div className="sc-generation-preview">
            <p>
              {t("To create:")}{" "}{preview.summary.toCreate}
              {" · "}{t("Skipped:")}{" "}{preview.summary.skipped}
              {" · "}{t("Conflicts:")}{" "}{preview.summary.conflicts}
            </p>

            {!preview.dryRun && <p>{t("Created:")}{" "}{preview.created}</p>}

            {preview.items.map((item) => (
              <div
                className="sc-manager-item"
                key={`${item.scheduleId}-${item.date}`}
              >
                <div>
                  <strong>{item.date}</strong>
                  <p>
                    {new Date(item.startsAt).toLocaleTimeString("en-GB", {
                      timeZone: "Asia/Ho_Chi_Minh",
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
                    {" · "}
                    {item.room ?? t("Unassigned")}
                  </p>
                  {item.reason && <small>{item.reason}</small>}
                </div>

                <strong
                  className={item.action === "CONFLICT" ? "sc-error" : ""}
                >
                  {item.action}
                </strong>
              </div>
            ))}
          </div>
        )}
      </section>

      {busy && <p role="status">{t("Processing...")}</p>}
      {error && (
        <p className="sc-error" role="alert">
          {errorText(error)}
        </p>
      )}
      {notice && (
        <p className="sc-status" role="status">
          {t(notice)}
        </p>
      )}
    </dialog>
  );
}
