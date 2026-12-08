import type { SavedSessionSummary } from "./account-api";
import type { ReportSource, renderSessionReport } from "./session-report-view";

let source: ReportSource | undefined;
let canShowDemo = true;
let renderReport: typeof renderSessionReport | undefined;
let loading = false;

function render(): void {
  renderReport?.(source, canShowDemo);
}

export function openSessionReports(): void {
  if (renderReport || loading) return;
  loading = true;
  const panel = document.querySelector<HTMLElement>("#reports")!;
  panel.textContent = "Loading session reports…";
  void import("./session-report-view").then((module) => {
    renderReport = module.renderSessionReport;
    render();
  }).catch(() => {
    panel.textContent = "Could not load reports. Open another page and try again.";
  }).finally(() => {
    loading = false;
  });
}

export function setReportAccess(signedIn: boolean): void {
  if (canShowDemo === !signedIn) return;
  canShowDemo = !signedIn;
  clearSessionReport();
}

export function clearSessionReport(): void {
  source = undefined;
  render();
}

export function showSessionReport(label: string, sessions: SavedSessionSummary[]): void {
  source = { label, sessions };
  render();
}
