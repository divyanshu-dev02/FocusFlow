import type { SavedSessionSummary } from "./account-api";
import { reportDay, summarizeReport } from "./report-summary";

const filters = document.querySelector<HTMLFormElement>("#report-filters")!;
const range = document.querySelector<HTMLSelectElement>("#report-range")!;
const metric = document.querySelector<HTMLSelectElement>("#report-metric")!;
const chart = document.querySelector<HTMLElement>("#report-chart")!;
const details = document.querySelector<HTMLElement>("#report-detail")!;
const rows = document.querySelector<HTMLTableSectionElement>("#report-rows")!;
const summary = document.querySelector<HTMLElement>("#report-summary")!;
const title = document.querySelector<HTMLElement>("#report-subtitle")!;
const status = document.querySelector<HTMLElement>("#report-status")!;
const print = document.querySelector<HTMLButtonElement>("#report-print")!;
const demo = document.querySelector<HTMLButtonElement>("#report-demo")!;

let source: { label: string; sessions: SavedSessionSummary[] } | undefined;
let demoAllowed = true;
let focusedDay: string | undefined;

function duration(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  return `${minutes}m ${seconds % 60}s`;
}

function dayLabel(day: string): string {
  return new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", year: "numeric" })
    .format(new Date(`${day}T12:00:00`));
}

function showReport(): void {
  chart.replaceChildren();
  rows.replaceChildren();
  summary.replaceChildren();
  details.textContent = "";
  filters.hidden = !source;
  title.textContent = source?.label ?? "";
  demo.hidden = !demoAllowed;
  print.disabled = true;
  if (!source) {
    status.textContent = demoAllowed
      ? "Sign in for learner reports, or open the sample report."
      : "Choose a learner in Activities to open their report.";
    return;
  }

  const data = summarizeReport(source.sessions, Number(range.value));
  const period = range.selectedOptions[0]?.textContent ?? "Selected period";
  status.textContent = data.included.length
    ? `${period}. Includes up to 20 recent saved sessions. Session times are descriptive observations.`
    : `${period}. There are no saved sessions for this period.`;
  print.disabled = !data.included.length;

  for (const [label, value] of [
    ["Sessions", String(data.included.length)],
    ["Total session time", duration(data.seconds)],
    ["Average session", duration(data.averageSeconds)],
    ["Sessions with recorded camera signal", String(data.cameraSessions)],
  ]) {
    const card = document.createElement("div");
    const term = document.createElement("dt");
    const result = document.createElement("dd");
    term.textContent = label;
    result.textContent = value;
    card.append(term, result);
    summary.append(card);
  }

  const durations = metric.value === "duration";
  const max = Math.max(1, ...data.days.map((day) => durations ? day.seconds : day.sessions));
  if (!data.days.some(({ day }) => day === focusedDay)) focusedDay = undefined;
  for (const group of data.days) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "report-bar";
    button.setAttribute("aria-pressed", String(group.day === focusedDay));
    const label = document.createElement("span");
    label.textContent = dayLabel(group.day);
    const bar = document.createElement("meter");
    bar.max = max;
    bar.value = durations ? group.seconds : group.sessions;
    bar.setAttribute("aria-hidden", "true");
    const value = document.createElement("strong");
    value.textContent = durations ? duration(group.seconds) : String(group.sessions);
    button.append(label, bar, value);
    button.addEventListener("click", () => {
      focusedDay = focusedDay === group.day ? undefined : group.day;
      for (const entry of chart.querySelectorAll("button")) entry.setAttribute("aria-pressed", "false");
      button.setAttribute("aria-pressed", String(Boolean(focusedDay)));
      updateRows();
    });
    chart.append(button);
  }

  function updateRows(): void {
    details.textContent = !data.included.length ? "" : focusedDay
      ? `Showing sessions for ${dayLabel(focusedDay)}.`
      : "Select a date bar to see sessions for that day.";
    rows.replaceChildren();
    for (const { day, session } of [...data.included].reverse()) {
      if (focusedDay && focusedDay !== day) continue;
      const row = rows.insertRow();
      for (const value of [
        dayLabel(day), duration(session.durationSeconds),
        ({ idle: "Off", warming: "Calibrating", limited: "Limited", steady: "Steady" } as Record<string, string>)[session.signalQuality] ?? "Unavailable",
      ]) row.insertCell().textContent = value;
    }
  }
  updateRows();
}

export function setReportAccess(signedIn: boolean): void {
  if (demoAllowed === !signedIn) return;
  demoAllowed = !signedIn;
  clearSessionReport();
}

export function clearSessionReport(): void {
  source = undefined;
  focusedDay = undefined;
  showReport();
}

export function showSessionReport(label: string, sessions: SavedSessionSummary[]): void {
  source = { label, sessions };
  focusedDay = undefined;
  showReport();
}

filters.addEventListener("submit", (event) => event.preventDefault());
range.addEventListener("change", () => { focusedDay = undefined; showReport(); });
metric.addEventListener("change", showReport);
print.addEventListener("click", () => window.print());
demo.addEventListener("click", () => {
  if (!demoAllowed) return;
  const sessions = [240, 370, 180, 525, 420, 600].map((durationSeconds, index) => {
    const date = new Date();
    date.setDate(date.getDate() - index * 2);
    return {
      id: String(index), durationSeconds, createdAt: `${reportDay(date)}T12:00:00`,
      steadyForwardSeconds: 0, approximateBlinkCount: null,
      signalQuality: index % 2 ? "idle" : "steady", notes: "",
    };
  });
  range.value = "30";
  showSessionReport("Sample learner · fictional data", sessions);
});

clearSessionReport();
