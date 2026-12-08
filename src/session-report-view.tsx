import { useState } from "react";
import { createRoot } from "react-dom/client";
import type { SavedSessionSummary } from "./account-api";
import { reportDay, summarizeReport } from "./report-summary";

export type ReportSource = { label: string; sessions: SavedSessionSummary[] };
type ReportMetric = "duration" | "count";
const periods = [
  { days: 7, label: "Last 7 days" },
  { days: 30, label: "Last 30 days" },
  { days: 0, label: "All available sessions" },
];
const cameraLabels: Readonly<Record<string, string>> = {
  idle: "Off", warming: "Calibrating", limited: "Limited", steady: "Steady",
};
const dateFormat = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", year: "numeric" });

function duration(seconds: number): string {
  return `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
}

function dayLabel(day: string): string {
  return dateFormat.format(new Date(`${day}T12:00:00`));
}

function sampleReport(): ReportSource {
  const now = new Date();
  return {
    label: "Sample learner · fictional data",
    sessions: [240, 370, 180, 525, 420, 600].map((durationSeconds, index) => {
      const date = new Date(now);
      date.setDate(now.getDate() - index * 2);
      return {
        id: String(index), durationSeconds, createdAt: `${reportDay(date)}T12:00:00`,
        steadyForwardSeconds: 0, approximateBlinkCount: null,
        signalQuality: index % 2 ? "idle" : "steady", notes: "",
      };
    }),
  };
}

function downloadCsv(entries: ReturnType<typeof summarizeReport>["included"]): void {
  const rows = [["Date", "Duration (seconds)", "Camera signal"]];
  for (const { day, session } of entries) {
    rows.push([day, String(session.durationSeconds), cameraLabels[session.signalQuality] ?? "Unavailable"]);
  }
  const csv = rows.map((row) => row.join(",")).join("\r\n");
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = "focusflow-session-report.csv";
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function SessionReport({ source, canShowDemo }: { source: ReportSource | undefined; canShowDemo: boolean }) {
  const [demoSource, setDemoSource] = useState<ReportSource>();
  const [days, setDays] = useState(30);
  const [metric, setMetric] = useState<ReportMetric>("duration");
  const [selection, setSelection] = useState<{ source: ReportSource; day: string }>();
  const activeSource = source ?? (canShowDemo ? demoSource : undefined);
  const data = summarizeReport(activeSource?.sessions ?? [], days);
  const selectedDay = selection?.source === activeSource ? selection?.day : undefined;
  const visibleRows = data.included.filter(({ day }) => !selectedDay || day === selectedDay).reverse();
  const period = periods.find((entry) => entry.days === days)?.label;
  const isDuration = metric === "duration";
  const max = Math.max(1, ...data.days.map((day) => isDuration ? day.seconds : day.sessions));
  const totals = [
    ["Sessions", data.included.length],
    ["Total session time", duration(data.seconds)],
    ["Average session", duration(data.averageSeconds)],
    ["Sessions with recorded camera signal", data.cameraSessions],
  ];

  return <>
    <div className="report-heading">
      <div>
        <h2 id="report-title">Session reports</h2>
        {activeSource && <p id="report-subtitle">{activeSource.label}</p>}
      </div>
      <div className="report-actions">
        <a className="button button-secondary" href="#accounts-card">Activities</a>
        {canShowDemo && <button className="button button-secondary" type="button" id="report-demo"
          onClick={() => { setDemoSource(sampleReport()); setDays(30); setSelection(undefined); }}>View sample report</button>}
        <button className="button button-secondary" type="button" disabled={!visibleRows.length}
          onClick={() => downloadCsv(visibleRows)}>Download CSV</button>
        <button className="button button-primary" type="button" id="report-print" disabled={!visibleRows.length}
          onClick={() => window.print()}>Print / Save PDF</button>
      </div>
    </div>
    {(!activeSource || !data.included.length) && <p id="report-status" role="status">
      {activeSource ? `${period}. There are no saved sessions for this period.`
        : canShowDemo ? "Sign in for learner reports, or open the sample report."
        : "Choose a learner in Activities to open their report."}
    </p>}
    {activeSource && <>
      <div id="report-filters" className="report-filters">
        <label htmlFor="report-range">Date range
          <select id="report-range" value={days} onChange={(event) => {
            setDays(Number(event.target.value));
            setSelection(undefined);
          }}>
            {periods.map((entry) => <option key={entry.days} value={entry.days}>{entry.label}</option>)}
          </select>
        </label>
        <label htmlFor="report-metric">Chart
          <select id="report-metric" value={metric} onChange={(event) => setMetric(event.target.value === "count" ? "count" : "duration")}>
            <option value="duration">Session time by day</option>
            <option value="count">Sessions by day</option>
          </select>
        </label>
      </div>
      {data.included.length > 0 && <>
        <p id="report-status" role="status">{period}. Includes up to 20 recent saved sessions. Session times are descriptive observations.</p>
        <dl className="report-summary" id="report-summary">
          {totals.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
        </dl>
        <div id="report-chart" className="report-chart" role="group" aria-label={isDuration ? "Session time by day" : "Sessions by day"}>
          {data.days.map((group) => <button key={group.day} type="button" className="report-bar"
            aria-pressed={group.day === selectedDay}
            onClick={() => setSelection(group.day === selectedDay ? undefined : { source: activeSource, day: group.day })}>
            <span>{dayLabel(group.day)}</span>
            <meter max={max} value={isDuration ? group.seconds : group.sessions} aria-hidden="true" />
            <strong>{isDuration ? duration(group.seconds) : group.sessions}</strong>
          </button>)}
        </div>
        <p id="report-detail" aria-live="polite">
          {selectedDay ? `Showing sessions for ${dayLabel(selectedDay)}.` : "Select a date bar to see sessions for that day."}
        </p>
        <table className="report-table">
          <caption>Saved sessions in this report</caption>
          <thead><tr><th scope="col">Date</th><th scope="col">Duration</th><th scope="col">Camera signal</th></tr></thead>
          <tbody id="report-rows">
            {visibleRows.map(({ day, session }) => <tr key={session.id}>
              <td>{dayLabel(day)}</td><td>{duration(session.durationSeconds)}</td>
              <td>{cameraLabels[session.signalQuality] ?? "Unavailable"}</td>
            </tr>)}
          </tbody>
        </table>
      </>}
    </>}
  </>;
}

const reportRoot = createRoot(document.querySelector("#reports")!);
export function renderSessionReport(source: ReportSource | undefined, canShowDemo: boolean): void {
  reportRoot.render(<SessionReport key={canShowDemo ? "guest" : "account"} source={source} canShowDemo={canShowDemo} />);
}
