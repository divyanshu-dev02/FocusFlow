import type { Quality } from "./signals";

export type AccessRole = "guardian" | "educator" | "therapist" | "caregiver";

export interface WorkspaceUser {
  id: string;
  email: string;
  displayName: string;
  role: AccessRole;
  mode: "cloud" | "demo";
}

export interface LearnerRecord {
  id: string;
  displayName: string;
  createdAt: string;
  accessRole: AccessRole;
  isOwner?: boolean;
}

export interface TaskAssignment {
  id: string;
  learnerId: string;
  title: string;
  instructions: string;
  createdAt: string;
  status: "assigned" | "completed";
  completedAt: string | null;
  celebrationStars: number;
}

export interface SessionRecord {
  id: string;
  learnerId: string;
  taskId: string | null;
  startedAt: string;
  endedAt: string;
  durationSeconds: number;
  cameraUsed: boolean;
  blinkCount: number | null;
  forwardFacingSeconds: number | null;
  trackingQuality: Quality | null;
}

export interface SessionSummary {
  sessionCount: number;
  totalDurationSeconds: number;
  cameraSessionCount: number;
  blinkObservationCount: number;
  totalApproximateBlinks: number;
  forwardFacingObservationCount: number;
  totalForwardFacingSeconds: number;
}

export function summarizeSessions(sessions: SessionRecord[]): SessionSummary {
  return sessions.reduce<SessionSummary>(
    (summary, session) => ({
      sessionCount: summary.sessionCount + 1,
      totalDurationSeconds: summary.totalDurationSeconds + session.durationSeconds,
      cameraSessionCount: summary.cameraSessionCount + Number(session.cameraUsed),
      blinkObservationCount: summary.blinkObservationCount + Number(session.blinkCount !== null),
      totalApproximateBlinks: summary.totalApproximateBlinks + (session.blinkCount ?? 0),
      forwardFacingObservationCount:
        summary.forwardFacingObservationCount + Number(session.forwardFacingSeconds !== null),
      totalForwardFacingSeconds:
        summary.totalForwardFacingSeconds + (session.forwardFacingSeconds ?? 0),
    }),
    {
      sessionCount: 0,
      totalDurationSeconds: 0,
      cameraSessionCount: 0,
      blinkObservationCount: 0,
      totalApproximateBlinks: 0,
      forwardFacingObservationCount: 0,
      totalForwardFacingSeconds: 0,
    },
  );
}

function csvCell(value: string | number | boolean | null): string {
  const text = value === null ? "" : String(value);
  const safeText = /^[\s]*[=+\-@]/.test(text) ? `'${text}` : text;
  return `"${safeText.replaceAll('"', '""')}"`;
}

export function createSessionReportCsv(
  learner: LearnerRecord,
  sessions: SessionRecord[],
  tasks: TaskAssignment[],
): string {
  const taskTitles = new Map(tasks.map((task) => [task.id, task.title]));
  const headers = [
    "Learner alias",
    "Session ID",
    "Started at",
    "Ended at",
    "Duration seconds",
    "Task",
    "Camera used",
    "Approximate blink observations",
    "Approximate forward-facing seconds",
    "Tracking quality",
    "Interpretation",
  ];
  const rows = sessions.map((session) => [
    learner.displayName,
    session.id,
    session.startedAt,
    session.endedAt,
    session.durationSeconds,
    session.taskId ? taskTitles.get(session.taskId) ?? "Task no longer available" : "",
    session.cameraUsed,
    session.blinkCount,
    session.forwardFacingSeconds,
    session.trackingQuality,
    "Approximate camera cues only; not a measure of focus, learning, or understanding.",
  ]);
  return [headers, ...rows].map((row) => row.map(csvCell).join(",")).join("\r\n");
}
