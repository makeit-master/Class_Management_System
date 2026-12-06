import { useId } from "react";
import type { Translate } from "../../lib/i18n";

export type AttendanceDay = { date: string; present: number; marked: number };

export default function AttendanceTrend({
  attendance,
  comparison,
  weekday,
  formatRate,
  t,
}: {
  attendance: AttendanceDay[];
  comparison: AttendanceDay[];
  weekday: Intl.DateTimeFormat;
  formatRate: (day: AttendanceDay) => string;
  t: Translate;
}) {
  const title = useId();
  const dayLabel = (date: string) =>
    weekday.format(new Date(date + "T00:00:00Z"));

  return (
    <figure className="attendance-trend">
      <div className="attendance-bars" role="img" aria-labelledby={title}>
        <span className="attendance-bars-label" id={title}>{t("Attendance trend by day")}</span>
        {attendance.map((day, index) => (
          <div className="attendance-bars-row" key={day.date} aria-hidden="true">
            <span>{dayLabel(day.date)}</span>
            <div className="attendance-bars-tracks">
              {[day, comparison[index]].map((entry, series) => (
                <div className="attendance-bars-track" key={series}>
                  {!!entry?.marked && (
                    <i
                      data-comparison={series === 1}
                      style={{ width: `${(entry.present / entry.marked) * 100}%` }}
                    />
                  )}
                </div>
              ))}
            </div>
            <strong>{formatRate(day)}</strong>
          </div>
        ))}
      </div>
      <figcaption className="attendance-trend-legend">
        <span>
          <i className="attendance-trend-current" />
          {t("Selected week")}
        </span>
        <span>
          <i className="attendance-trend-previous" />
          {t("Previous week")}
        </span>
      </figcaption>
      <details className="attendance-trend-data">
        <summary>{t("View daily data")}</summary>
        <table aria-label={t("Daily attendance rates")}>
          <thead>
            <tr>
              <th scope="col">{t("Day")}</th>
              <th scope="col">{t("Selected week")}</th>
              <th scope="col">{t("Previous week")}</th>
            </tr>
          </thead>
          <tbody>
            {attendance.map((day, index) => (
              <tr key={day.date}>
                <th scope="row">{dayLabel(day.date)}</th>
                <td>{formatRate(day)}</td>
                <td>
                  {comparison[index] ? formatRate(comparison[index]) : "—"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </figure>
  );
}
