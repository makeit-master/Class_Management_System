import { useEffect, useState } from "react";
import {
  ArrowRight,
  BookOpen,
  CalendarDays,
  CheckCheck,
  Clock3,
  Download,
  GraduationCap,
  UsersRound,
} from "lucide-react";
import { useAuth } from "../../auth/auth-context";
import Button from "../../components/ui/Button";
import SectionHeading from "../../components/ui/SectionHeading";
import { apiClient } from "../../lib/api-client";
import { useLocale } from "../../lib/i18n";
import "./Dashboard.css";

type Period = "this-week" | "last-week";
type AttendanceDay = { date: string; present: number; marked: number };
type Dashboard = {
  students: number;
  classes: number;
  teachers: number | null;
  attendance: AttendanceDay[];
  upcoming: {
    id: string;
    startsAt: string;
    endsAt: string;
    class: {
      name: string;
      room: string | null;
      teacher: { user: { fullName: string } };
    };
  }[];
  activity: {
    id: string;
    kind: "ENROLLED" | "ATTENDANCE";
    at: string;
    studentName: string | null;
    className: string;
  }[];
  asOf: string;
};

const zone = "Asia/Ho_Chi_Minh";
const number = new Intl.NumberFormat("en-GB");
const rate = (present: number, marked: number) =>
  marked ? `${((present / marked) * 100).toFixed(1)}%` : "—";

function dashboardMetrics(data: Dashboard) {
  const totals = data.attendance.reduce(
    (sum, value) => ({
      present: sum.present + value.present,
      marked: sum.marked + value.marked,
    }),
    { present: 0, marked: 0 },
  );
  return [
    {
      title: "Active students",
      value: number.format(data.students),
      raw: data.students,
      icon: UsersRound,
      color: "violet",
    },
    {
      title: "Active classes",
      value: number.format(data.classes),
      raw: data.classes,
      icon: BookOpen,
      color: "blue",
    },
    ...(data.teachers === null
      ? []
      : [
          {
            title: "Active teachers",
            value: number.format(data.teachers),
            raw: data.teachers,
            icon: GraduationCap,
            color: "orange",
          },
        ]),
    {
      title: "Attendance rate",
      value: rate(totals.present, totals.marked),
      raw: totals.marked ? rate(totals.present, totals.marked) : "",
      icon: CheckCheck,
      color: "green",
    },
  ];
}

function exportKpis(data: Dashboard) {
  const rows = [
    "Metric,Value",
    ...dashboardMetrics(data).map((metric) => `${metric.title},${metric.raw}`),
    "",
    "Date,Present,Marked,Rate",
    ...data.attendance.map(
      (item) =>
        `${item.date},${item.present},${item.marked},${item.marked ? rate(item.present, item.marked) : ""}`,
    ),
  ];
  const url = URL.createObjectURL(
    new Blob(["\uFEFF", rows.join("\r\n"), "\r\n"], {
      type: "text/csv;charset=utf-8",
    }),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = `classflow-dashboard-${data.attendance[0].date}.csv`;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function DashboardPage({
  navigate,
}: {
  navigate: (page: "Schedule") => void;
}) {
  const { token } = useAuth();
  const { t, locale } = useLocale();
  const dateFormat = new Intl.DateTimeFormat(locale, {
    timeZone: zone,
    dateStyle: "medium",
  });
  const eventFormat = new Intl.DateTimeFormat(locale, {
    timeZone: zone,
    dateStyle: "medium",
    timeStyle: "short",
  });
  const clock = new Intl.DateTimeFormat(locale, {
    timeZone: zone,
    hour: "2-digit",
    minute: "2-digit",
  });
  const weekday = new Intl.DateTimeFormat(locale, {
    timeZone: zone,
    weekday: "short",
  });
  const [period, setPeriod] = useState<Period>("this-week");
  const [refresh, setRefresh] = useState(0);
  const [result, setResult] = useState<{
    token: string;
    period: Period;
    refresh: number;
    data?: Dashboard;
    error?: string;
  }>();
  useEffect(() => {
    if (!token) return;
    let live = true;
    void apiClient<Dashboard>(`/dashboard?period=${period}`, { token }).then(
      (data) => {
        if (live) setResult({ token, period, refresh, data });
      },
      (error: unknown) => {
        if (live)
          setResult({
            token,
            period,
            refresh,
            error:
              error instanceof Error
                ? error.message
                : "Unable to load dashboard.",
          });
      },
    );
    return () => {
      live = false;
    };
  }, [token, period, refresh]);
  const current =
    result &&
    result.token === token &&
    result.period === period &&
    result.refresh === refresh
      ? result
      : undefined;
  const data = current?.data;
  return (
    <div className="dashboard-figma">
      <div className="page-toolbar dashboard-toolbar">
        <div className="greeting">
          <h2>
            {t("School overview", "Tổng quan trường học")}
            <span className="violet-text">.</span>
          </h2>
          {data && (
            <p>
              {dateFormat.format(new Date(data.asOf))} ·{" "}
              {t("Vietnam time", "giờ Việt Nam")}
            </p>
          )}
        </div>
        <div className="toolbar-actions">
          <Button
            disabled={!data}
            onClick={() => {
              if (data) exportKpis(data);
            }}
          >
            <Download size={16} /> {t("Export KPIs CSV", "Xuất chỉ số CSV")}
          </Button>
        </div>
      </div>
      <label className="dashboard-period">
        {t("Attendance period", "Kỳ điểm danh")}
        <select
          value={period}
          onChange={(event) =>
            setPeriod(
              event.target.value === "last-week" ? "last-week" : "this-week",
            )
          }
        >
          <option value="this-week">{t("This week", "Tuần này")}</option>
          <option value="last-week">{t("Last week", "Tuần trước")}</option>
        </select>
      </label>
      {!current && (
        <p role="status">
          {t("Loading dashboard…", "Đang tải bảng tổng quan…")}
        </p>
      )}
      {current?.error && (
        <div className="card dashboard-message" role="alert">
          {current.error}{" "}
          <Button onClick={() => setRefresh((value) => value + 1)}>
            {t("Retry", "Thử lại")}
          </Button>
        </div>
      )}
      {data && (
        <>
          <section
            className="stats-grid"
            aria-label={t("Dashboard KPIs", "Chỉ số tổng quan")}
          >
            {dashboardMetrics(data).map((metric) => (
              <div className="stat-card card" key={metric.title}>
                <div className="stat-top">
                  <span>
                    {t(
                      metric.title,
                      (
                        {
                          "Active students": "Học sinh đang học",
                          "Active classes": "Lớp đang hoạt động",
                          "Active teachers": "Giáo viên đang hoạt động",
                          "Attendance rate": "Tỷ lệ có mặt",
                        } as Record<string, string>
                      )[metric.title],
                    )}
                  </span>
                  <span className={`icon-tile ${metric.color}`}>
                    <metric.icon size={21} aria-hidden="true" />
                  </span>
                </div>
                <div className="stat-main">
                  <span className="stat-value">{metric.value}</span>
                </div>
              </div>
            ))}
          </section>
          <div className="dashboard-middle">
            <section className="card attendance-card">
              <SectionHeading
                title={t("Attendance overview", "Tổng quan điểm danh")}
                subtitle={t(
                  "Present out of marked attendance in completed sessions.",
                  "Tỷ lệ có mặt trên tổng lượt đã điểm danh ở các buổi đã hoàn thành.",
                )}
              />
              {data.attendance.some((item) => item.marked) ? (
                <ul
                  className="dashboard-attendance"
                  aria-label={t(
                    "Daily attendance rates",
                    "Tỷ lệ điểm danh theo ngày",
                  )}
                >
                  {data.attendance.map((item) => (
                    <li key={item.date}>
                      <span>
                        {weekday.format(new Date(item.date + "T00:00:00Z"))}
                      </span>
                      <div className="progress-track violet" aria-hidden="true">
                        <i
                          style={{
                            width: item.marked
                              ? `${(item.present / item.marked) * 100}%`
                              : "0%",
                          }}
                        />
                      </div>
                      <span>{rate(item.present, item.marked)}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="muted">
                  {t(
                    "No marked attendance for this week.",
                    "Tuần này chưa có điểm danh.",
                  )}
                </p>
              )}
            </section>
            <section className="card upcoming-card">
              <SectionHeading
                title={t("Upcoming sessions", "Buổi học sắp tới")}
              />
              {!data.upcoming.length && (
                <p className="muted">
                  {t("No upcoming sessions.", "Chưa có buổi học sắp tới.")}
                </p>
              )}
              <div className="class-timeline">
                {data.upcoming.map((item) => (
                  <div className="upcoming-class" key={item.id}>
                    <div className="class-line violet" />
                    <div className="upcoming-inner">
                      <div className="class-time">
                        <Clock3 size={13} />{" "}
                        {dateFormat.format(new Date(item.startsAt))} ·{" "}
                        {clock.format(new Date(item.startsAt))}–
                        {clock.format(new Date(item.endsAt))}
                      </div>
                      <div className="class-title-row">
                        <h4>{item.class.name}</h4>
                        {item.class.room && (
                          <span className="muted">{item.class.room}</span>
                        )}
                      </div>
                      <p className="muted">
                        {item.class.teacher.user.fullName}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
              <button
                className="card-footer-link"
                type="button"
                onClick={() => navigate("Schedule")}
              >
                {t("View full schedule", "Xem toàn bộ lịch học")}{" "}
                <ArrowRight size={15} />
              </button>
            </section>
          </div>
          <section className="card activity-card">
            <SectionHeading
              title={t("Recent activity", "Hoạt động gần đây")}
              subtitle={t(
                "Enrollment starts and latest attendance marks over the last 14 days.",
                "Ghi danh mới và lượt điểm danh gần nhất trong 14 ngày qua.",
              )}
            />
            {!data.activity.length && (
              <p className="muted">
                {t("No recent activity.", "Chưa có hoạt động gần đây.")}
              </p>
            )}
            <div className="activity-list">
              {data.activity.map((item) => (
                <div className="activity-item" key={item.id}>
                  <span className="activity-icon violet">
                    {item.kind === "ENROLLED" ? (
                      <CalendarDays size={17} />
                    ) : (
                      <CheckCheck size={17} />
                    )}
                  </span>
                  <div className="activity-copy">
                    <p>
                      {item.kind === "ENROLLED" ? (
                        <>
                          <b>{item.studentName}</b> enrolled in{" "}
                          <b>{item.className}</b>
                        </>
                      ) : (
                        <>
                          Attendance marked for <b>{item.className}</b>
                        </>
                      )}
                    </p>
                  </div>
                  <time dateTime={item.at}>
                    {eventFormat.format(new Date(item.at))}
                  </time>
                </div>
              ))}
            </div>
          </section>
        </>
      )}
    </div>
  );
}
