import type { AccessRole } from "./workspace-data";

export type WorkspaceView =
  | "overview"
  | "session"
  | "learners"
  | "tasks"
  | "progress"
  | "observations"
  | "notes"
  | "companion";

export interface RoleCapabilities {
  views: readonly WorkspaceView[];
  manageLearners: boolean;
  assignTasks: boolean;
  reviewReports: boolean;
  cameraObservations: boolean;
  useNotes: boolean;
  useCompanion: boolean;
}

const FULL_WORKSPACE: readonly WorkspaceView[] = [
  "overview",
  "session",
  "learners",
  "tasks",
  "progress",
  "observations",
  "notes",
  "companion",
];

export const ROLE_CAPABILITIES: Record<AccessRole, RoleCapabilities> = {
  educator: {
    views: FULL_WORKSPACE,
    manageLearners: true,
    assignTasks: true,
    reviewReports: true,
    cameraObservations: true,
    useNotes: true,
    useCompanion: true,
  },
  guardian: {
    views: ["overview", "session", "learners", "tasks", "progress", "observations", "notes"],
    manageLearners: true,
    assignTasks: true,
    reviewReports: true,
    cameraObservations: true,
    useNotes: true,
    useCompanion: false,
  },
  therapist: {
    views: FULL_WORKSPACE,
    manageLearners: false,
    assignTasks: true,
    reviewReports: true,
    cameraObservations: true,
    useNotes: true,
    useCompanion: true,
  },
  caregiver: {
    views: ["overview", "session", "learners", "tasks"],
    manageLearners: false,
    assignTasks: false,
    reviewReports: false,
    cameraObservations: false,
    useNotes: false,
    useCompanion: false,
  },
};

export function canAccessView(role: AccessRole, view: WorkspaceView): boolean {
  return ROLE_CAPABILITIES[role].views.includes(view);
}
