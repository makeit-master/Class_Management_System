import { useId } from "react";
import type { Translate } from "../../lib/i18n";

export type AttendanceDay = { date: string; present: number; marked: number };

const steps = [100, 75, 50, 25, 0];
const chartHeight = 144;

function points(days: AttendanceDay[]) {
  return days.map((day, index) => {
    const x = (360 / 7) * (index + 0.5);
    return day.marked
      ? { x, y: 8 + chartHeight * (1 - day.present / day.marked) }
      : null;
  });
}

function segments(series: ReturnType<typeof points>) {
  const paths: string[] = [];
  let path = "";
  for (const point of series) {
    if (point) {
      path += `${path ? " L" : "M"}${point.x},${point.y}`;
    } else if (path) {
      paths.push(path);
      path = "";
    }
  }
  if (path) paths.push(path);
  return paths;
}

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
  const selected = points(attendance);
  const previous = points(comparison);
  const dayLabel = (date: string) =>
    weekday.format(new Date(date + "T00:00:00Z"));

  return (
    <figure className="attendance-trend">
      <div className="attendance-trend-plot">
        <div className="attendance-trend-scale" aria-hidden="true">
          {steps.map((step) => (
            <span key={step}>{step}%</span>
          ))}
        </div>
        <svg
          viewBox="0 0 360 160"
          preserveAspectRatio="none"
          role="img"
          aria-labelledby={title}
        >
          <title id={title}>{t("Attendance trend by day")}</title>
          {steps.map((step) => {
            const y = 8 + chartHeight * (1 - step / 100);
            return (
              <line
                className="attendance-trend-grid"
                key={step}
                x1="0"
                x2="360"
                y1={y}
                y2={y}
              />
            );
          })}
          {([previous, selected] as const).map((series, index) => (
            <g
              key={index}
              className={
                index === 0
                  ? "attendance-trend-previous"
                  : "attendance-trend-current"
              }
            >
              {segments(series).map((path) => (
                <path
                  key={path}
                  d={path}
                  fill="none"
                  vectorEffect="non-scaling-stroke"
                />
              ))}
              {series.map(
                (point) =>
                  point && (
                    <circle key={point.x} cx={point.x} cy={point.y} r="3" />
                  ),
              )}
            </g>
          ))}
        </svg>
        <div className="attendance-trend-days" aria-hidden="true">
          {attendance.map((day) => (
            <span key={day.date}>{dayLabel(day.date)}</span>
          ))}
        </div>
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
