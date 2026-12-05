import { useEffect, useState } from "react";
import { Bell, CheckCheck } from "lucide-react";
import { apiClient } from "../../lib/api-client";
import { useLocale } from "../../lib/i18n";

type Notification = {
  id: string;
  at: string;
} & (
  | { kind: "REGISTRATION"; count: number }
  | { kind: "UPCOMING" | "OVERDUE"; className: string }
);

function savedReadIds(key: string): string[] {
  try {
    const ids: unknown = JSON.parse(localStorage.getItem(key) ?? "[]");
    return Array.isArray(ids)
      ? ids.filter((id): id is string => typeof id === "string").slice(-100)
      : [];
  } catch {
    return [];
  }
}

export default function HeaderNotifications({
  userId,
  token,
  open,
  onToggle,
  onNavigate,
}: {
  userId: string;
  token: string;
  open: boolean;
  onToggle: () => void;
  onNavigate: (page: "Dashboard" | "Attendance" | "Schedule") => void;
}) {
  const { t, locale } = useLocale();
  const storageKey = `classflow_notifications_read:${userId}`;
  const [readIds, setReadIds] = useState(() => savedReadIds(storageKey));
  const [refresh, setRefresh] = useState(0);
  const [result, setResult] = useState<{
    items: Notification[];
    failed: boolean;
  }>();
  const items = result?.items ?? [];
  const unread = items.filter((item) => !readIds.includes(item.id)).length;
  const dateTime = new Intl.DateTimeFormat(locale, {
    timeZone: "Asia/Ho_Chi_Minh",
    dateStyle: "medium",
    timeStyle: "short",
  });

  useEffect(() => {
    const controller = new AbortController();
    void apiClient<Notification[]>("/dashboard/notifications", {
      token,
      signal: controller.signal,
    }).then(
      (items) => {
        if (!controller.signal.aborted) setResult({ items, failed: false });
      },
      () => {
        if (!controller.signal.aborted) {
          setResult((previous) => ({
            items: previous?.items ?? [],
            failed: true,
          }));
        }
      },
    );
    return () => controller.abort();
  }, [token, refresh]);

  function markRead(ids: string[]) {
    const next = [...new Set([...readIds, ...ids])].slice(-100);
    setReadIds(next);
    try {
      localStorage.setItem(storageKey, JSON.stringify(next));
    } catch {
      // Read state remains available for the current session if storage is blocked.
    }
  }

  return (
    <div className="header-popover-anchor">
      <button
        type="button"
        className="header-icon-button"
        aria-label={t("Notifications")}
        aria-expanded={open}
        onClick={() => {
          if (!open && result) setRefresh((value) => value + 1);
          onToggle();
        }}
      >
        <Bell size={19} aria-hidden="true" />
        {unread > 0 && <span className="notification-dot" aria-hidden="true" />}
      </button>
      {open && (
        <section
          className="header-dropdown notifications-menu"
          aria-label={t("Notifications")}
        >
          <div className="header-dropdown-heading">
            <strong>{t("Notifications")}</strong>
            <span>{t("{count} unread", { count: unread })}</span>
          </div>
          {!result ? (
            <p className="header-empty" role="status">
              {t("Loading notifications…")}
            </p>
          ) : null}
          {result?.failed && (
            <div className="header-empty" role="alert">
              <p>{t("Unable to load notifications.")}</p>
              <button
                className="header-clear"
                type="button"
                onClick={() => setRefresh((value) => value + 1)}
              >
                {t("Retry")}
              </button>
            </div>
          )}
          {result && !result.failed && !items.length && (
            <p className="header-empty">{t("You're all caught up.")}</p>
          )}
          <div className="header-notification-list">
            {items.map((item) => (
              <button
                type="button"
                className="header-notification"
                key={item.id}
                onClick={() => {
                  markRead([item.id]);
                  onNavigate(
                    item.kind === "REGISTRATION"
                      ? "Dashboard"
                      : item.kind === "OVERDUE"
                        ? "Attendance"
                        : "Schedule",
                  );
                }}
              >
                <span
                  aria-hidden="true"
                  className={
                    readIds.includes(item.id)
                      ? "header-read-spacer"
                      : "header-unread-dot"
                  }
                />
                <span>
                  <strong>
                    {item.kind === "REGISTRATION"
                      ? t("{count} registrations awaiting review", {
                          count: item.count,
                        })
                      : t(
                          item.kind === "OVERDUE"
                            ? "Session awaiting completion"
                            : "Upcoming session",
                        )}
                  </strong>
                  {item.kind !== "REGISTRATION" && (
                    <small>
                      {item.className} · {dateTime.format(new Date(item.at))}
                    </small>
                  )}
                  {!readIds.includes(item.id) && (
                    <span className="notification-sr">
                      {t("Unread notification")}
                    </span>
                  )}
                </span>
              </button>
            ))}
          </div>
          {unread > 0 && (
            <button
              type="button"
              className="header-clear"
              onClick={() => markRead(items.map((item) => item.id))}
            >
              <CheckCheck size={15} aria-hidden="true" />{" "}
              {t("Mark all as read")}
            </button>
          )}
        </section>
      )}
    </div>
  );
}
