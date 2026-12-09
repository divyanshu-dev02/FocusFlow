import { FaceLandmarker, FilesetResolver } from "@mediapipe/tasks-vision";
import { describeCameraError } from "./camera-errors";
import {
  BlinkCounter,
  calculateEyeAspectRatio,
  ObservationWindow,
  PoseSmoother,
  poseFromTransformationMatrix,
} from "./signals";
import {
  completeTask,
  createLearner,
  createTask,
  demoModeAllowed,
  deleteLearner,
  enterDemo,
  getCurrentWorkspaceUser,
  inviteCollaborator,
  listLearners,
  listSessions,
  listTasks,
  saveSession,
  signIn,
  signOut,
  signUp,
  supabaseConfigured,
} from "./supabase";
import type {
  AccessRole,
  LearnerRecord,
  SessionRecord,
  TaskAssignment,
  WorkspaceUser,
} from "./workspace-data";
import { createSessionReportCsv, summarizeSessions } from "./workspace-data";
import {
  canAccessView,
  ROLE_CAPABILITIES,
  type RoleCapabilities,
  type WorkspaceView,
} from "./workspace-permissions";
import "./style.css";

interface AgentSuggestion {
  title: string;
  detail: string;
}

interface AgentReflection {
  reflection: string;
  suggestions: AgentSuggestion[];
  educatorQuestion: string;
}

interface ApiError {
  error?: string;
}

const WORKSPACE_VIEWS: Record<WorkspaceView, { title: string; description: string }> = {
  overview: {
    title: "Overview",
    description: "A welcoming starting place for educator-led learning support.",
  },
  session: {
    title: "Learning session",
    description: "Run an optional check-in with camera only when you choose.",
  },
  learners: {
    title: "Learners",
    description: "View learner aliases shared with you; owners can manage profiles.",
  },
  tasks: {
    title: "Learning tasks",
    description: "Offer small, flexible activities and celebrate participation.",
  },
  progress: {
    title: "Progress & reports",
    description: "Review recorded sessions and export a factual observation report.",
  },
  observations: {
    title: "Observations",
    description: "Review approximate signals with context and care.",
  },
  notes: {
    title: "Educator notes",
    description: "Private reflections saved in this browser.",
  },
  companion: {
    title: "AI companion",
    description: "Optional ideas for you to review; nothing changes automatically.",
  },
};

const ROLE_DASHBOARDS: Record<AccessRole, { title: string; description: string }> = {
  educator: {
    title: "Plan the next supportive step",
    description: "Manage learner profiles, offer flexible activities, and review session observations.",
  },
  guardian: {
    title: "Stay connected to the learning circle",
    description: "See shared activities and session notes, and coordinate with the people supporting your learner.",
  },
  therapist: {
    title: "Review shared learning observations",
    description: "Use session records and team context to shape practical, learner-led support.",
  },
  caregiver: {
    title: "Today’s support, at a comfortable pace",
    description: "Open the assigned activity or record a simple session check-in. Camera analysis is not enabled here.",
  },
};

const MODEL_URL =
  "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task";
const VISION_WASM_URL = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.35/wasm";
const elements = {
  app: document.querySelector<HTMLElement>("#app")!,
  authScreen: document.querySelector<HTMLElement>("#auth-screen")!,
  authForm: document.querySelector<HTMLFormElement>("#auth-form")!,
  authEmail: document.querySelector<HTMLInputElement>("#auth-email")!,
  authPassword: document.querySelector<HTMLInputElement>("#auth-password")!,
  authName: document.querySelector<HTMLInputElement>("#auth-name")!,
  authRole: document.querySelector<HTMLSelectElement>("#auth-role")!,
  authSignupFields: document.querySelector<HTMLElement>("#auth-signup-fields")!,
  authSubmit: document.querySelector<HTMLButtonElement>("#auth-submit")!,
  authSwitch: document.querySelector<HTMLButtonElement>("#auth-switch")!,
  authStatus: document.querySelector<HTMLElement>("#auth-status")!,
  demoForm: document.querySelector<HTMLFormElement>("#demo-form")!,
  demoName: document.querySelector<HTMLInputElement>("#demo-name")!,
  demoRole: document.querySelector<HTMLSelectElement>("#demo-role")!,
  accountChip: document.querySelector<HTMLElement>("#account-chip")!,
  accountSignOut: document.querySelector<HTMLButtonElement>("#account-signout")!,
  learnerPicker: document.querySelector<HTMLElement>("#learner-picker")!,
  activeLearner: document.querySelector<HTMLSelectElement>("#active-learner")!,
  learnerForm: document.querySelector<HTMLFormElement>("#learner-form")!,
  learnerName: document.querySelector<HTMLInputElement>("#learner-name")!,
  learnerList: document.querySelector<HTMLElement>("#learner-list")!,
  shareForm: document.querySelector<HTMLFormElement>("#share-form")!,
  shareEmail: document.querySelector<HTMLInputElement>("#share-email")!,
  shareRole: document.querySelector<HTMLSelectElement>("#share-role")!,
  shareStatus: document.querySelector<HTMLElement>("#share-status")!,
  taskForm: document.querySelector<HTMLFormElement>("#task-form")!,
  taskTitle: document.querySelector<HTMLInputElement>("#task-title")!,
  taskInstructions: document.querySelector<HTMLTextAreaElement>("#task-instructions")!,
  taskList: document.querySelector<HTMLElement>("#task-list")!,
  activeTask: document.querySelector<HTMLSelectElement>("#active-task")!,
  reportSummary: document.querySelector<HTMLElement>("#report-summary")!,
  sessionHistory: document.querySelector<HTMLElement>("#session-history")!,
  downloadReport: document.querySelector<HTMLButtonElement>("#download-report")!,
  progressStatus: document.querySelector<HTMLElement>("#progress-status")!,
  sessionFinish: document.querySelector<HTMLButtonElement>("#session-finish")!,
  cameraConsent: document.querySelector<HTMLInputElement>("#camera-consent")!,
  sessionLearnerName: document.querySelector<HTMLElement>("#session-learner-name")!,
  workspace: document.querySelector<HTMLElement>("#workspace")!,
  pageTitle: document.querySelector<HTMLElement>("#page-title")!,
  viewHeading: document.querySelector<HTMLElement>(".view-heading")!,
  viewTitle: document.querySelector<HTMLElement>("#view-title")!,
  viewDescription: document.querySelector<HTMLElement>("#view-description")!,
  dashboardRole: document.querySelector<HTMLElement>("#dashboard-role")!,
  dashboardTitle: document.querySelector<HTMLElement>("#dashboard-title")!,
  dashboardDescription: document.querySelector<HTMLElement>("#dashboard-description")!,
  dashboardStats: document.querySelector<HTMLElement>("#dashboard-stats")!,
  overviewTitle: document.querySelector<HTMLElement>("#overview-title")!,
  overviewDescription: document.querySelector<HTMLElement>("#overview-description")!,
  globalCameraStatus: document.querySelector<HTMLElement>("#global-camera-status")!,
  globalCameraLabel: document.querySelector<HTMLElement>("#global-camera-label")!,
  globalCameraStop: document.querySelector<HTMLButtonElement>("#global-camera-stop")!,
  today: document.querySelector<HTMLElement>("#today-label")!,
  sessionToggle: document.querySelector<HTMLButtonElement>("#session-toggle")!,
  cameraToggle: document.querySelector<HTMLButtonElement>("#camera-toggle")!,
  cameraRoleNotice: document.querySelector<HTMLElement>("#camera-role-notice")!,
  cameraError: document.querySelector<HTMLElement>("#camera-error")!,
  sessionStatus: document.querySelector<HTMLElement>("#session-status-text")!,
  timer: document.querySelector<HTMLElement>("#session-timer")!,
  video: document.querySelector<HTMLVideoElement>("#camera-video")!,
  cameraStage: document.querySelector<HTMLElement>("#camera-stage")!,
  cameraPlaceholder: document.querySelector<HTMLElement>("#camera-placeholder")!,
  cameraLiveLabel: document.querySelector<HTMLElement>("#camera-live-label")!,
  videoFallback: document.querySelector<HTMLElement>("#video-fallback")!,
  quality: document.querySelector<HTMLElement>("#quality-label")!,
  qualityBadge: document.querySelector<HTMLElement>("#signal-quality")!,
  pose: document.querySelector<HTMLElement>("#pose-label")!,
  poseDetail: document.querySelector<HTMLElement>("#pose-detail")!,
  poseValue: document.querySelector<HTMLElement>("#pose-value")!,
  blink: document.querySelector<HTMLElement>("#blink-label")!,
  blinkDetail: document.querySelector<HTMLElement>("#blink-detail")!,
  blinkValue: document.querySelector<HTMLElement>("#blink-value")!,
  dwell: document.querySelector<HTMLElement>("#dwell-label")!,
  dwellValue: document.querySelector<HTMLElement>("#dwell-value")!,
  notes: document.querySelector<HTMLTextAreaElement>("#educator-notes")!,
  notesSaved: document.querySelector<HTMLElement>("#notes-saved")!,
  clearNotes: document.querySelector<HTMLButtonElement>("#clear-notes")!,
  agentForm: document.querySelector<HTMLFormElement>("#agent-form")!,
  agentContext: document.querySelector<HTMLTextAreaElement>("#agent-context")!,
  agentConsent: document.querySelector<HTMLInputElement>("#agent-consent")!,
  agentConsentText: document.querySelector<HTMLElement>("#agent-consent-text")!,
  agentPrivacy: document.querySelector<HTMLElement>("#agent-privacy")!,
  agentSubmit: document.querySelector<HTMLButtonElement>("#agent-submit")!,
  agentStatus: document.querySelector<HTMLElement>("#agent-status")!,
  agentResults: document.querySelector<HTMLElement>("#agent-results")!,
  agentReflection: document.querySelector<HTMLElement>("#agent-reflection-text")!,
  agentSuggestions: document.querySelector<HTMLElement>("#agent-suggestions")!,
  agentQuestion: document.querySelector<HTMLElement>("#agent-question-text")!,
  toast: document.querySelector<HTMLElement>("#toast")!,
};

let landmarker: FaceLandmarker | null = null;
let landmarkerPromise: Promise<FaceLandmarker> | null = null;
let cameraStream: MediaStream | null = null;
let cameraRequestId = 0;
let animationFrame = 0;
let sessionStartedAt: number | null = null;
let sessionElapsedMs = 0;
let lastVideoTime = -1;
let toastTimeout = 0;
let saveTimeout = 0;
let blinkCounter = new BlinkCounter();
let observations = new ObservationWindow();
let poseSmoother = new PoseSmoother();
let agentReady = false;
let agentRequestActive = false;
let authIsSignUp = false;
let currentUser: WorkspaceUser | null = null;
let learners: LearnerRecord[] = [];
let currentTasks: TaskAssignment[] = [];
let currentSessions: SessionRecord[] = [];
let sessionWallClockStartedAt: string | null = null;
let sessionLearnerId: string | null = null;
let sessionCameraUsed = false;
let savingSession = false;
let sessionTaskId: string | null = null;
let pendingSessionRecord: SessionRecord | null = null;

type RoleToggleCapability = Exclude<keyof RoleCapabilities, "views">;
const ROLE_TOGGLE_CAPABILITIES: RoleToggleCapability[] = [
  "manageLearners",
  "assignTasks",
  "reviewReports",
  "cameraObservations",
  "useNotes",
  "useCompanion",
];

function isRoleToggleCapability(value: string): value is RoleToggleCapability {
  return ROLE_TOGGLE_CAPABILITIES.includes(value as RoleToggleCapability);
}

function activeWorkspaceRole(): AccessRole {
  return activeLearner()?.accessRole ?? currentUser?.role ?? "educator";
}

function updateWorkspaceView(): void {
  const hash = window.location.hash.slice(1);
  const role = activeWorkspaceRole();
  const requestedView = Object.hasOwn(WORKSPACE_VIEWS, hash) ? (hash as WorkspaceView) : null;
  const activeView =
    requestedView && canAccessView(role, requestedView) ? requestedView : "overview";
  const view = WORKSPACE_VIEWS[activeView];
  elements.workspace.dataset.activeView = activeView;
  elements.workspace.dataset.activeRole = role;
  elements.cameraRoleNotice.hidden = ROLE_CAPABILITIES[role].cameraObservations;
  elements.pageTitle.textContent = view.title;
  elements.viewTitle.textContent = view.title;
  elements.viewDescription.textContent = view.description;
  elements.viewHeading.hidden = activeView === "overview";
  document.title = `${view.title} · FocusFlow`;

  document.querySelectorAll<HTMLAnchorElement>("[data-view-link]").forEach((link) => {
    const targetView = link.dataset.viewLink;
    const allowed =
      targetView !== undefined &&
      Object.hasOwn(WORKSPACE_VIEWS, targetView) &&
      canAccessView(role, targetView as WorkspaceView);
    link.hidden = !allowed;
    if (link.closest("nav")) {
      if (targetView === activeView) link.setAttribute("aria-current", "page");
      else link.removeAttribute("aria-current");
    }
  });

  document.querySelectorAll<HTMLElement>("[data-role-capability]").forEach((element) => {
    const capability = element.dataset.roleCapability;
    if (capability && isRoleToggleCapability(capability)) {
      element.hidden = !ROLE_CAPABILITIES[role][capability];
    }
  });

  if (window.location.hash && activeView !== hash) {
    window.history.replaceState(null, "", "#overview");
  }
  window.scrollTo({
    top: 0,
    behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth",
  });
}

function updateGlobalCameraStatus(active: boolean): void {
  elements.globalCameraLabel.textContent = active ? "Camera on · processed here" : "Camera off";
  elements.globalCameraStatus.dataset.active = active ? "true" : "false";
  elements.globalCameraStop.hidden = !active;
}

function accessRoleLabel(role: AccessRole): string {
  return role[0]!.toUpperCase() + role.slice(1);
}

function selectedAccessRole(value: string): AccessRole | null {
  return value === "guardian" || value === "educator" || value === "therapist" || value === "caregiver"
    ? value
    : null;
}

function setAuthStatus(message: string, state: "info" | "error" = "info"): void {
  elements.authStatus.textContent = message;
  elements.authStatus.dataset.state = state;
}

function setAuthMode(signUpMode: boolean): void {
  authIsSignUp = signUpMode;
  elements.authSignupFields.hidden = !signUpMode;
  elements.authName.required = signUpMode;
  elements.authPassword.autocomplete = signUpMode ? "new-password" : "current-password";
  elements.authSubmit.textContent = signUpMode ? "Create account" : "Sign in";
  elements.authSwitch.textContent = signUpMode ? "I already have an account" : "Create an account";
  setAuthStatus("");
}

function showAuthScreen(message = ""): void {
  elements.app.hidden = true;
  elements.authScreen.hidden = false;
  setAuthStatus(message, message ? "error" : "info");
}

function activeLearner(): LearnerRecord | undefined {
  return learners.find((learner) => learner.id === elements.activeLearner.value);
}

function renderRoleDashboard(): void {
  const role = activeWorkspaceRole();
  const dashboard = ROLE_DASHBOARDS[role];
  const selectedLearner = activeLearner();
  const assignedTasks = currentTasks.filter((task) => task.status === "assigned").length;
  const completedTasks = currentTasks.filter((task) => task.status === "completed").length;

  elements.dashboardRole.textContent = `${accessRoleLabel(role)} dashboard`;
  elements.dashboardTitle.textContent = dashboard.title;
  elements.dashboardDescription.textContent = dashboard.description;
  elements.overviewTitle.textContent = `${accessRoleLabel(role)} workspace`;
  elements.overviewDescription.textContent = dashboard.description;
  elements.dashboardStats.replaceChildren();

  const statsByRole: Record<AccessRole, Array<[string, string]>> = {
    educator: [
      ["Learners in your circle", learners.length.toString()],
      ["Activities ready", assignedTasks.toString()],
      ["Sessions to review", currentSessions.length.toString()],
    ],
    guardian: [
      ["Learner profiles", learners.length.toString()],
      ["Activities to celebrate", completedTasks.toString()],
      ["Sessions together", currentSessions.length.toString()],
    ],
    therapist: [
      ["Shared learners", learners.length.toString()],
      ["Session records", currentSessions.length.toString()],
      ["Activities in progress", assignedTasks.toString()],
    ],
    caregiver: [
      ["Selected learner", selectedLearner?.displayName ?? "None yet"],
      ["Assigned activities", assignedTasks.toString()],
      ["Completed activities", completedTasks.toString()],
    ],
  };
  const stats = statsByRole[role];

  for (const [label, value] of stats) {
    const stat = document.createElement("div");
    stat.className = "role-dashboard-stat";
    const name = document.createElement("span");
    name.textContent = label;
    const count = document.createElement("strong");
    count.textContent = value;
    stat.append(name, count);
    elements.dashboardStats.append(stat);
  }
}

function updateLearnerSelection(): void {
  const previousSelection = elements.activeLearner.value;
  elements.activeLearner.replaceChildren();
  if (learners.length === 0) {
    elements.sessionLearnerName.textContent = "Choose a learner";
    const emptyOption = document.createElement("option");
    emptyOption.value = "";
    emptyOption.textContent = ROLE_CAPABILITIES[activeWorkspaceRole()].manageLearners
      ? "Add a learner first"
      : "No learner shared with this role";
    elements.activeLearner.append(emptyOption);
    elements.activeLearner.disabled = true;
    elements.sessionToggle.disabled = true;
    elements.activeTask.disabled = true;
    elements.learnerPicker.hidden = true;
    return;
  }

  elements.activeLearner.disabled = sessionStartedAt !== null || savingSession;
  elements.learnerPicker.hidden = false;
  for (const learner of learners) {
    const option = document.createElement("option");
    option.value = learner.id;
    option.textContent = learner.displayName;
    elements.activeLearner.append(option);
  }
  elements.activeLearner.value = learners.some((learner) => learner.id === previousSelection)
    ? previousSelection
    : learners[0]!.id;
  elements.sessionLearnerName.textContent = activeLearner()?.displayName ?? "Choose a learner";
  elements.sessionToggle.disabled = sessionWallClockStartedAt !== null || learners.length === 0;
  elements.activeTask.disabled = sessionWallClockStartedAt !== null;
}

function renderLearners(): void {
  elements.learnerList.replaceChildren();
  if (!learners.length) {
    const empty = document.createElement("p");
    empty.className = "empty-state";
    empty.textContent = ROLE_CAPABILITIES[activeWorkspaceRole()].manageLearners
      ? "No learner aliases yet. Add one to start a session or assign a task."
      : "No learner profiles are shared with this role yet. Ask a guardian or educator to share one.";
    elements.learnerList.append(empty);
  }
  for (const learner of learners) {
    const card = document.createElement("article");
    card.className = "learner-list-item";
    const identity = document.createElement("div");
    const name = document.createElement("strong");
    name.textContent = learner.displayName;
    const date = document.createElement("span");
    date.textContent = `${accessRoleLabel(learner.accessRole)} · Added ${new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(new Date(learner.createdAt))}`;
    identity.append(name, date);
    card.append(identity);
    if (learner.isOwner && ROLE_CAPABILITIES[learner.accessRole].manageLearners) {
      const deleteButton = document.createElement("button");
      deleteButton.type = "button";
      deleteButton.className = "account-signout";
      deleteButton.textContent = "Delete profile and records";
      deleteButton.addEventListener("click", () => void handleDeleteLearner(learner));
      card.append(deleteButton);
    }
    elements.learnerList.append(card);
  }
  updateLearnerSelection();
  const demo = currentUser?.mode === "demo";
  const selectedLearner = activeLearner();
  elements.shareForm.hidden =
    demo ||
    !selectedLearner?.isOwner ||
    !ROLE_CAPABILITIES[activeWorkspaceRole()].manageLearners;
  for (const control of elements.shareForm.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLButtonElement>("input, select, button")) {
    control.disabled = elements.shareForm.hidden;
  }
  if (elements.shareForm.hidden) {
    elements.shareStatus.textContent = demo
      ? "Sharing is available after online sign-in is configured."
      : "Only learner owners with a guardian or educator role can share access.";
  } else {
    elements.shareStatus.textContent = "Collaborators need a confirmed FocusFlow account.";
  }
}

function renderTasks(): void {
  elements.taskList.replaceChildren();
  elements.activeTask.replaceChildren();
  const noTask = document.createElement("option");
  noTask.value = "";
  noTask.textContent = "No linked task";
  elements.activeTask.append(noTask);
  for (const task of currentTasks) {
    if (task.status !== "assigned") continue;
    const option = document.createElement("option");
    option.value = task.id;
    option.textContent = task.title;
    elements.activeTask.append(option);
  }

  const learner = activeLearner();
  const canAssignTasks = ROLE_CAPABILITIES[activeWorkspaceRole()].assignTasks;
  elements.taskForm.hidden = !learner || !canAssignTasks;
  if (!learner) {
    const empty = document.createElement("p");
    empty.className = "empty-state";
    empty.textContent = ROLE_CAPABILITIES[activeWorkspaceRole()].manageLearners
      ? "Add or select a learner alias before assigning a task."
      : "Ask a guardian or educator to share a learner profile with this account.";
    elements.taskList.append(empty);
    return;
  }

  if (!canAssignTasks) {
    const permission = document.createElement("p");
    permission.className = "empty-state";
    permission.textContent = "Caregivers can complete assigned activities; guardians, educators, and therapists create them.";
    elements.taskList.append(permission);
  }

  if (currentTasks.length === 0) {
    const empty = document.createElement("p");
    empty.className = "empty-state";
    empty.textContent = `No tasks assigned to ${learner.displayName} yet.`;
    elements.taskList.append(empty);
  }
  for (const task of currentTasks) {
    const card = document.createElement("article");
    card.className = "task-list-item";
    const content = document.createElement("div");
    const title = document.createElement("h3");
    title.textContent = task.title;
    const instructions = document.createElement("p");
    instructions.textContent = task.instructions;
    const status = document.createElement("span");
    status.className = `task-status${task.status === "completed" ? " task-status-complete" : ""}`;
    status.textContent =
      task.status === "completed"
        ? `Completed · ${"★".repeat(task.celebrationStars)}`
        : "Ready when the learner is";
    content.append(title, instructions, status);
    card.append(content);
    if (task.status === "assigned") {
      const completeButton = document.createElement("button");
      completeButton.type = "button";
      completeButton.className = "button button-secondary";
      completeButton.textContent = "Celebrate completion";
      completeButton.addEventListener("click", () => void handleCompleteTask(task.id));
      card.append(completeButton);
    }
    elements.taskList.append(card);
  }
}

function formatReportDuration(seconds: number | null): string {
  if (seconds === null) return "Not available";
  return `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
}

function renderProgress(): void {
  const summary = summarizeSessions(currentSessions);
  const completedTasks = currentTasks.filter((task) => task.status === "completed").length;
  const stats: Array<[string, string]> = [
    ["Sessions recorded", summary.sessionCount.toString()],
    ["Total session time", formatReportDuration(summary.totalDurationSeconds)],
    ["Sessions with camera", summary.cameraSessionCount.toString()],
    ["Tasks celebrated", completedTasks.toString()],
    ["Approx. blink observations", summary.blinkObservationCount ? `About ${summary.totalApproximateBlinks}` : "Unavailable"],
    ["Forward-facing time observed", summary.forwardFacingObservationCount
      ? formatReportDuration(summary.totalForwardFacingSeconds)
      : "Unavailable"],
  ];
  elements.reportSummary.replaceChildren();
  for (const [label, value] of stats) {
    const card = document.createElement("div");
    card.className = "report-stat";
    const title = document.createElement("span");
    title.textContent = label;
    const result = document.createElement("strong");
    result.textContent = value;
    card.append(title, result);
    elements.reportSummary.append(card);
  }

  const tasksById = new Map(currentTasks.map((task) => [task.id, task.title]));
  elements.sessionHistory.replaceChildren();
  if (currentSessions.length === 0) {
    const row = document.createElement("tr");
    const cell = document.createElement("td");
    cell.colSpan = 7;
    cell.className = "empty-state";
    cell.textContent = "Completed learning sessions will appear here.";
    row.append(cell);
    elements.sessionHistory.append(row);
  }
  for (const session of currentSessions) {
    const row = document.createElement("tr");
    const values = [
      new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(
        new Date(session.startedAt),
      ),
      formatReportDuration(session.durationSeconds),
      session.taskId ? tasksById.get(session.taskId) ?? "Task no longer available" : "—",
      session.cameraUsed ? "Used" : "Not used",
      session.blinkCount === null ? "Unavailable" : `About ${session.blinkCount}`,
      session.forwardFacingSeconds === null
        ? "Unavailable"
        : formatReportDuration(session.forwardFacingSeconds),
      session.trackingQuality ?? "Unavailable",
    ];
    for (const value of values) {
      const cell = document.createElement("td");
      cell.textContent = value;
      row.append(cell);
    }
    elements.sessionHistory.append(row);
  }
  elements.downloadReport.disabled = !activeLearner() || currentSessions.length === 0;
  elements.progressStatus.textContent = currentSessions.length
    ? "Report includes session records and approximate cues only. It excludes educator notes and raw video."
    : "No report data yet. Complete a session to create the first record.";
}

async function loadSelectedLearnerData(): Promise<void> {
  const learner = activeLearner();
  if (!currentUser || !learner) {
    currentTasks = [];
    currentSessions = [];
    renderTasks();
    renderProgress();
    renderRoleDashboard();
    return;
  }
  [currentTasks, currentSessions] = await Promise.all([
    listTasks(currentUser, learner.id),
    listSessions(currentUser, learner.id),
  ]);
  renderTasks();
  renderProgress();
  renderRoleDashboard();
}

async function reloadWorkspaceData(): Promise<void> {
  if (!currentUser) throw new Error("Sign in before loading workspace data.");
  learners = await listLearners(currentUser);
  renderLearners();
  await loadSelectedLearnerData();
  updateWorkspaceView();
  elements.accountChip.textContent = `${currentUser.displayName} · ${accessRoleLabel(activeWorkspaceRole())}`;
}

async function openWorkspace(user: WorkspaceUser): Promise<void> {
  currentUser = user;
  learners = [];
  currentTasks = [];
  currentSessions = [];
  await reloadWorkspaceData();
  elements.authScreen.hidden = true;
  elements.app.hidden = false;
  if (ROLE_CAPABILITIES[activeWorkspaceRole()].useNotes) loadNotes();
  else {
    elements.notes.value = "";
    elements.notesSaved.textContent = "Notes are not available for this role";
  }
  void checkAgentAvailability();
}

async function initializeAccess(): Promise<void> {
  elements.authForm.hidden = !supabaseConfigured;
  elements.demoForm.hidden = !demoModeAllowed;
  elements.authSwitch.hidden = !supabaseConfigured;
  if (!supabaseConfigured) {
    setAuthStatus(
      demoModeAllowed
        ? "Online sign-in isn't configured. Use the local demo to explore; it is not secure or shared."
        : "Sign-in is unavailable because this deployment has no account service configured.",
      "info",
    );
  }
  try {
    const user = await getCurrentWorkspaceUser();
    if (user) await openWorkspace(user);
  } catch (error) {
    showAuthScreen(error instanceof Error ? error.message : "Couldn't restore the workspace.");
  }
}

async function handleAuthentication(event: SubmitEvent): Promise<void> {
  event.preventDefault();
  elements.authSubmit.disabled = true;
  setAuthStatus(authIsSignUp ? "Creating your account…" : "Signing in…");
  try {
    if (authIsSignUp) {
      const role = selectedAccessRole(elements.authRole.value);
      if (!role) {
        setAuthStatus("Choose one of the listed roles.", "error");
        return;
      }
      const result = await signUp(
        elements.authEmail.value.trim(),
        elements.authPassword.value,
        elements.authName.value.trim(),
        role,
      );
      if (result.confirmationRequired || !result.user) {
        elements.authPassword.value = "";
        setAuthMode(false);
        setAuthStatus("Check your email to confirm the account, then sign in here.");
        return;
      }
      await openWorkspace(result.user);
    } else {
      await openWorkspace(await signIn(elements.authEmail.value.trim(), elements.authPassword.value));
    }
    elements.authPassword.value = "";
  } catch (error) {
    showAuthScreen(error instanceof Error ? error.message : "Sign-in failed. Please try again.");
  } finally {
    elements.authSubmit.disabled = false;
  }
}

async function handleDemoAccess(event: SubmitEvent): Promise<void> {
  event.preventDefault();
  const role = selectedAccessRole(elements.demoRole.value);
  const displayName = elements.demoName.value.trim();
  if (!role) {
    setAuthStatus("Choose one of the listed demo roles.", "error");
    return;
  }
  if (!displayName) {
    setAuthStatus("Enter a display name or nickname.", "error");
    return;
  }
  try {
    await openWorkspace(await enterDemo(displayName, role));
  } catch (error) {
    showAuthScreen(error instanceof Error ? error.message : "Couldn't open local demo.");
  }
}

async function handleSignOut(): Promise<void> {
  if (!currentUser) return;
  if (sessionWallClockStartedAt !== null || pendingSessionRecord) {
    showToast("Finish and save the current session before signing out.");
    return;
  }
  elements.accountSignOut.disabled = true;
  try {
    window.clearTimeout(saveTimeout);
    try {
      localStorage.setItem(notesStorageKey(), elements.notes.value);
    } catch {
      elements.notesSaved.textContent = "Notes could not be saved before sign-out.";
    }
    stopCamera();
    await signOut(currentUser);
    currentUser = null;
    learners = [];
    currentTasks = [];
    currentSessions = [];
    elements.notes.value = "";
    window.history.replaceState(null, "", "#overview");
    updateWorkspaceView();
    showAuthScreen("You have signed out.");
  } catch (error) {
    showToast(error instanceof Error ? error.message : "Couldn't sign out.");
  } finally {
    elements.accountSignOut.disabled = false;
  }
}

async function handleCreateLearner(event: SubmitEvent): Promise<void> {
  event.preventDefault();
  if (!currentUser || !ROLE_CAPABILITIES[activeWorkspaceRole()].manageLearners) return;
  const displayName = elements.learnerName.value.trim();
  if (!displayName) return;
  try {
    await createLearner(currentUser, displayName);
    elements.learnerName.value = "";
    await reloadWorkspaceData();
    showToast("Learner alias added.");
  } catch (error) {
    showToast(error instanceof Error ? error.message : "Couldn't add the learner.");
  }
}

async function handleDeleteLearner(learner: LearnerRecord): Promise<void> {
  if (
    !currentUser ||
    !learner.isOwner ||
    !ROLE_CAPABILITIES[learner.accessRole].manageLearners
  ) return;
  const confirmed = window.confirm(
    `Delete the "${learner.displayName}" learner profile, linked tasks, and session records? This cannot be undone.`,
  );
  if (!confirmed) return;
  try {
    await deleteLearner(currentUser, learner.id);
    await reloadWorkspaceData();
    showToast("Learner profile and linked records deleted.");
  } catch (error) {
    showToast(error instanceof Error ? error.message : "Couldn't delete the learner profile.");
  }
}

async function handleInviteCollaborator(event: SubmitEvent): Promise<void> {
  event.preventDefault();
  const learner = activeLearner();
  if (
    !currentUser ||
    !learner?.isOwner ||
    !ROLE_CAPABILITIES[activeWorkspaceRole()].manageLearners ||
    currentUser.mode === "demo"
  ) return;
  const role = elements.shareRole.value;
  if (role !== "guardian" && role !== "educator" && role !== "therapist" && role !== "caregiver") {
    elements.shareStatus.textContent = "Choose one of the listed roles.";
    return;
  }
  elements.shareStatus.textContent = "Sharing access…";
  try {
    await inviteCollaborator(currentUser, learner.id, elements.shareEmail.value.trim(), role);
    elements.shareEmail.value = "";
    elements.shareStatus.textContent = "Access shared with the confirmed account.";
  } catch (error) {
    elements.shareStatus.textContent = error instanceof Error ? error.message : "Couldn't share access.";
  }
}

async function handleCreateTask(event: SubmitEvent): Promise<void> {
  event.preventDefault();
  const learner = activeLearner();
  if (!currentUser || !learner || !ROLE_CAPABILITIES[activeWorkspaceRole()].assignTasks) return;
  const title = elements.taskTitle.value.trim();
  const instructions = elements.taskInstructions.value.trim();
  if (!title || !instructions) {
    showToast("Add a task title and a short instruction.");
    return;
  }
  try {
    await createTask(currentUser, learner.id, title, instructions);
    elements.taskTitle.value = "";
    elements.taskInstructions.value = "";
    await loadSelectedLearnerData();
    showToast("Optional learning task assigned.");
  } catch (error) {
    showToast(error instanceof Error ? error.message : "Couldn't assign the task.");
  }
}

async function handleCompleteTask(taskId: string): Promise<void> {
  if (!currentUser) return;
  try {
    await completeTask(currentUser, taskId);
    await loadSelectedLearnerData();
    showToast("Task marked complete. One celebration star added.");
  } catch (error) {
    showToast(error instanceof Error ? error.message : "Couldn't update task progress.");
  }
}

function downloadSessionReport(): void {
  if (!ROLE_CAPABILITIES[activeWorkspaceRole()].reviewReports) return;
  const learner = activeLearner();
  if (!learner || currentSessions.length === 0) return;
  const report = createSessionReportCsv(learner, currentSessions, currentTasks);
  const file = new Blob([`\uFEFF${report}`], { type: "text/csv;charset=utf-8" });
  const objectUrl = URL.createObjectURL(file);
  const link = document.createElement("a");
  const safeName = learner.displayName.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  link.href = objectUrl;
  link.download = `focusflow-${safeName || "learner"}-session-report.csv`;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1_000);
}

async function handleLearnerChanged(): Promise<void> {
  elements.sessionLearnerName.textContent = activeLearner()?.displayName ?? "Choose a learner";
  updateWorkspaceView();
  elements.accountChip.textContent = currentUser
    ? `${currentUser.displayName} · ${accessRoleLabel(activeWorkspaceRole())}`
    : "";
  if (ROLE_CAPABILITIES[activeWorkspaceRole()].useNotes) loadNotes();
  else {
    window.clearTimeout(saveTimeout);
    elements.notes.value = "";
    elements.notesSaved.textContent = "Notes are not available for this role";
  }
  try {
    await loadSelectedLearnerData();
  } catch (error) {
    elements.progressStatus.textContent =
      error instanceof Error ? error.message : "Couldn't load the selected learner's records.";
    showToast(elements.progressStatus.textContent);
  }
}

function initializePointerTrail(): void {
  const canvas = document.querySelector<HTMLCanvasElement>("#pointer-trail");
  if (
    !canvas ||
    !window.matchMedia("(pointer: fine)").matches ||
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  ) {
    return;
  }

  const context = canvas.getContext("2d");
  if (!context) return;

  const points: Array<{ x: number; y: number; time: number }> = [];
  let frame = 0;
  let pointerActive = false;
  let width = window.innerWidth;
  let height = window.innerHeight;
  let pixelRatio = Math.min(window.devicePixelRatio || 1, 2);

  const resize = (): void => {
    width = window.innerWidth;
    height = window.innerHeight;
    pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(width * pixelRatio);
    canvas.height = Math.round(height * pixelRatio);
    context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
  };

  const draw = (now: number): void => {
    frame = 0;
    context.clearRect(0, 0, width, height);
    while (points.length && now - points[0]!.time > 420) points.shift();

    for (let index = 1; index < points.length; index += 1) {
      const previous = points[index - 1]!;
      const point = points[index]!;
      const age = now - point.time;
      context.beginPath();
      context.moveTo(previous.x, previous.y);
      context.lineTo(point.x, point.y);
      context.lineCap = "round";
      context.lineWidth = Math.max(1, 3.5 * (1 - age / 460));
      context.strokeStyle = `rgba(199, 226, 158, ${Math.max(0, 0.3 * (1 - age / 460))})`;
      context.stroke();
    }

    const tip = points.at(-1);
    if (pointerActive && tip) {
      context.beginPath();
      context.arc(tip.x, tip.y, 3, 0, Math.PI * 2);
      context.fillStyle = "rgba(224, 240, 190, 0.8)";
      context.fill();
      context.beginPath();
      context.arc(tip.x, tip.y, 8, 0, Math.PI * 2);
      context.strokeStyle = "rgba(224, 240, 190, 0.28)";
      context.lineWidth = 1;
      context.stroke();
    }

    if (pointerActive || points.length) frame = window.requestAnimationFrame(draw);
  };

  const scheduleDraw = (): void => {
    if (!frame) frame = window.requestAnimationFrame(draw);
  };

  resize();
  window.addEventListener("resize", resize, { passive: true });
  window.addEventListener(
    "pointermove",
    (event) => {
      if (event.pointerType !== "mouse" && event.pointerType !== "pen") return;
      pointerActive = true;
      points.push({ x: event.clientX, y: event.clientY, time: performance.now() });
      if (points.length > 22) points.shift();
      scheduleDraw();
    },
    { passive: true },
  );
  window.addEventListener(
    "pointerleave",
    () => {
      pointerActive = false;
      scheduleDraw();
    },
    { passive: true },
  );
}

function updateDate(): void {
  elements.today.textContent = new Intl.DateTimeFormat(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
  }).format(new Date());
}

function formatTime(totalSeconds: number): string {
  const minutes = Math.floor(totalSeconds / 60).toString().padStart(2, "0");
  const seconds = (totalSeconds % 60).toString().padStart(2, "0");
  return `${minutes}:${seconds}`;
}

function updateTimer(): void {
  if (sessionStartedAt !== null) {
    const totalSeconds = Math.floor((sessionElapsedMs + performance.now() - sessionStartedAt) / 1_000);
    elements.timer.textContent = formatTime(totalSeconds);
  }
}

function showToast(message: string): void {
  elements.toast.textContent = message;
  elements.toast.classList.add("toast-visible");
  window.clearTimeout(toastTimeout);
  toastTimeout = window.setTimeout(() => elements.toast.classList.remove("toast-visible"), 3_500);
}

function setSessionActive(active: boolean): void {
  if (active) {
    if (sessionWallClockStartedAt === null) {
      sessionWallClockStartedAt = new Date().toISOString();
      sessionLearnerId = activeLearner()?.id ?? null;
      sessionTaskId = elements.activeTask.value || null;
      blinkCounter = new BlinkCounter();
      observations = new ObservationWindow();
      sessionCameraUsed = false;
      pendingSessionRecord = null;
      elements.cameraConsent.checked = false;
    }
    sessionStartedAt = performance.now();
    elements.sessionToggle.innerHTML = '<span class="button-icon" aria-hidden="true">Ⅱ</span><span>Pause session</span>';
    elements.sessionStatus.textContent = "Session in progress";
    elements.sessionToggle.classList.add("button-stop");
    elements.sessionFinish.hidden = false;
    elements.activeLearner.disabled = true;
    elements.activeTask.disabled = true;
    updateTimer();
    return;
  }

  if (sessionStartedAt !== null) {
    sessionElapsedMs += performance.now() - sessionStartedAt;
    sessionStartedAt = null;
  }
  resetCameraUI();
  elements.sessionToggle.innerHTML = `<span class="button-icon" aria-hidden="true">▶</span><span>${sessionElapsedMs > 0 ? "Resume session" : "Start session"}</span>`;
  elements.sessionStatus.textContent = sessionElapsedMs > 0 ? "Session paused" : "Ready when you are";
  elements.sessionToggle.classList.remove("button-stop");
  elements.sessionFinish.hidden = sessionWallClockStartedAt === null;
  elements.activeLearner.disabled = sessionWallClockStartedAt !== null || learners.length === 0;
  elements.activeTask.disabled = sessionWallClockStartedAt !== null;
  updateTimer();
}

async function finishSession(): Promise<void> {
  if (!currentUser) {
    showToast("Sign in before saving a learning session.");
    return;
  }
  if (sessionLearnerId === null || sessionWallClockStartedAt === null) {
    showToast("Start a session and choose a learner before saving.");
    return;
  }
  if (savingSession) return;

  if (sessionStartedAt !== null) {
    sessionElapsedMs += performance.now() - sessionStartedAt;
    sessionStartedAt = null;
  }
  stopCamera();
  elements.sessionToggle.classList.remove("button-stop");
  elements.sessionToggle.innerHTML = '<span class="button-icon" aria-hidden="true">▶</span><span>Resume session</span>';
  elements.sessionToggle.disabled = true;
  elements.sessionStatus.textContent = "Saving session…";
  elements.sessionFinish.disabled = true;
  elements.sessionFinish.textContent = "Saving…";
  elements.activeLearner.disabled = true;
  savingSession = true;

  pendingSessionRecord ??= {
    id: crypto.randomUUID(),
    learnerId: sessionLearnerId,
    taskId: sessionTaskId,
    startedAt: sessionWallClockStartedAt,
    endedAt: new Date().toISOString(),
    durationSeconds: Math.floor(sessionElapsedMs / 1_000),
    cameraUsed: sessionCameraUsed,
    blinkCount: sessionCameraUsed && blinkCounter.hasEyeSamples ? blinkCounter.blinkCount : null,
    forwardFacingSeconds:
      sessionCameraUsed && observations.hasPoseSamples ? observations.steadyDurationSeconds : null,
    trackingQuality: sessionCameraUsed && observations.hasPoseSamples ? observations.quality : null,
  };

  try {
    await saveSession(currentUser, pendingSessionRecord);
    currentSessions = [pendingSessionRecord, ...currentSessions];
    renderProgress();
    sessionElapsedMs = 0;
    sessionWallClockStartedAt = null;
    sessionLearnerId = null;
    sessionTaskId = null;
    sessionCameraUsed = false;
    pendingSessionRecord = null;
    blinkCounter = new BlinkCounter();
    observations = new ObservationWindow();
    elements.timer.textContent = "00:00";
    elements.sessionStatus.textContent = "Session saved";
    elements.sessionToggle.innerHTML = '<span class="button-icon" aria-hidden="true">▶</span><span>Start session</span>';
    elements.sessionFinish.hidden = true;
    elements.sessionFinish.textContent = "Finish & save";
    elements.activeLearner.disabled = learners.length === 0;
    elements.activeTask.disabled = false;
    elements.cameraConsent.checked = false;
    showToast("Session saved. Camera cues are approximate observations, not a focus score.");
  } catch (error) {
    elements.sessionStatus.textContent = "Session not saved · retry below";
    elements.sessionFinish.disabled = false;
    elements.sessionFinish.textContent = "Retry save";
    showToast(error instanceof Error ? error.message : "Couldn't save the session.");
  } finally {
    savingSession = false;
    elements.sessionToggle.disabled = Boolean(pendingSessionRecord);
  }
}

function formatPose(value: number): string {
  return `${Math.round(value)}°`;
}

function updateSignalQuality(quality: "idle" | "warming" | "limited" | "steady"): void {
  const labels = {
    idle: "Camera off",
    warming: "Warming up",
    limited: "Limited tracking",
    steady: "Tracking stable",
  };
  elements.quality.textContent = labels[quality];
  elements.qualityBadge.dataset.quality = quality;
}

function updateObservations(result: ReturnType<FaceLandmarker["detectForVideo"]>, timestamp: number): void {
  const matrix = result.facialTransformationMatrixes?.[0]?.data;
  const pose = poseSmoother.add(matrix ? poseFromTransformationMatrix(matrix) : null);
  observations.addPose(pose, timestamp);

  if (!pose) {
    elements.pose.textContent = "Face not in view";
    elements.poseDetail.textContent = "Camera cues pause when no face is found";
    elements.poseValue.textContent = "—";
    elements.dwell.textContent = "Waiting for a clear view";
    elements.dwellValue.textContent = "—";
    elements.blink.textContent = "Not available";
    elements.blinkDetail.textContent = "No face signal";
    elements.blinkValue.textContent = "—";
    updateSignalQuality("limited");
    return;
  }

  const direction =
    Math.abs(pose.yaw) < 12 ? "Facing forward" : pose.yaw < 0 ? "Turned left" : "Turned right";
  elements.pose.textContent = direction;
  elements.poseDetail.textContent = `Head angle · yaw ${formatPose(pose.yaw)} · pitch ${formatPose(pose.pitch)} · roll ${formatPose(pose.roll)}`;
  elements.poseValue.textContent = `${formatPose(pose.yaw)}`;
  elements.dwell.textContent = "Approximate forward-facing time";
  elements.dwellValue.textContent = formatTime(observations.steadyDurationSeconds);

  const landmarks = result.faceLandmarks?.[0];
  const ear = landmarks ? calculateEyeAspectRatio(landmarks) : null;
  const count = blinkCounter.addSample(ear, timestamp);
  elements.blink.textContent = blinkCounter.hasEyeSamples ? "Approximate count" : "Eye signal unavailable";
  elements.blinkDetail.textContent = blinkCounter.isCalibrating
    ? "Learning a brief eye baseline"
    : blinkCounter.hasEyeSamples
      ? "Since camera started · rough estimate"
      : "Try a clearer, front-facing view";
  elements.blinkValue.textContent = blinkCounter.hasEyeSamples ? count.toString() : "—";
  updateSignalQuality(observations.quality);
}

function renderLoop(): void {
  if (!cameraStream || !landmarker) return;
  if (elements.video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA && elements.video.currentTime !== lastVideoTime) {
    lastVideoTime = elements.video.currentTime;
    const timestamp = performance.now();
    try {
      const result = landmarker.detectForVideo(elements.video, timestamp);
      updateObservations(result, timestamp);
    } catch (error) {
      stopCamera();
      const detail = error instanceof Error ? ` ${error.message}` : "";
      showToast(`Camera tracking stopped unexpectedly.${detail}`);
      return;
    }
  }
  animationFrame = window.requestAnimationFrame(renderLoop);
}

async function getLandmarker(): Promise<FaceLandmarker> {
  if (landmarker) return landmarker;
  if (!landmarkerPromise) {
    landmarkerPromise = (async () => {
      const vision = await FilesetResolver.forVisionTasks(VISION_WASM_URL);
      const createdLandmarker = await FaceLandmarker.createFromOptions(vision, {
        baseOptions: { modelAssetPath: MODEL_URL },
        runningMode: "VIDEO",
        numFaces: 1,
        outputFacialTransformationMatrixes: true,
      });
      landmarker = createdLandmarker;
      return createdLandmarker;
    })().catch((error: unknown) => {
      landmarkerPromise = null;
      throw error;
    });
  }
  return landmarkerPromise;
}

function resetCameraUI(): void {
  cameraRequestId += 1;
  window.cancelAnimationFrame(animationFrame);
  cameraStream?.getTracks().forEach((track) => track.stop());
  cameraStream = null;
  updateGlobalCameraStatus(false);
  elements.cameraToggle.disabled = false;
  elements.video.srcObject = null;
  elements.cameraError.hidden = true;
  elements.cameraStage.classList.remove("camera-active");
  elements.cameraPlaceholder.hidden = false;
  elements.cameraLiveLabel.hidden = true;
  elements.videoFallback.hidden = true;
  elements.cameraToggle.innerHTML = '<svg viewBox="0 0 16 16" aria-hidden="true"><rect x="2" y="4" width="8" height="8" rx="2" /><path d="m10 6 4-2v8l-4-2z" /></svg><span>Start camera</span>';
  elements.pose.textContent = "Waiting to begin";
  elements.poseDetail.textContent = "A broad orientation cue";
  elements.poseValue.textContent = "—";
  elements.blink.textContent = "Not available";
  elements.blinkDetail.textContent = "A rough eye-movement cue";
  elements.blinkValue.textContent = "—";
  elements.dwell.textContent = "—";
  elements.dwellValue.textContent = "—";
  poseSmoother = new PoseSmoother();
  updateSignalQuality("idle");
}

async function startCamera(): Promise<void> {
  if (!ROLE_CAPABILITIES[activeWorkspaceRole()].cameraObservations) {
    showToast("Camera observations are not available for this role.");
    return;
  }
  if (sessionStartedAt === null) {
    showToast("Start or resume the session before enabling the camera.");
    return;
  }
  if (!navigator.mediaDevices?.getUserMedia) {
    showToast("Camera access isn't available in this browser. You can still take notes.");
    return;
  }
  if (!elements.cameraConsent.checked) {
    showToast("Confirm appropriate permission before using the camera.");
    return;
  }

  const requestId = ++cameraRequestId;
  let setupStage = "requesting camera access";
  elements.cameraError.hidden = true;
  elements.cameraToggle.disabled = true;
  elements.cameraToggle.querySelector("span")!.textContent = "Connecting…";
  try {
    lastVideoTime = -1;
    cameraStream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: {
        facingMode: { ideal: "user" },
        width: { ideal: 640 },
        height: { ideal: 480 },
        frameRate: { ideal: 15 },
      },
    });
    if (requestId !== cameraRequestId || sessionStartedAt === null) {
      cameraStream.getTracks().forEach((track) => track.stop());
      cameraStream = null;
      updateGlobalCameraStatus(false);
      return;
    }
    sessionCameraUsed = true;
    updateGlobalCameraStatus(true);
    elements.video.srcObject = cameraStream;
    setupStage = "starting the camera preview";
    await elements.video.play();
    if (requestId !== cameraRequestId || sessionStartedAt === null) return;
    elements.cameraStage.classList.add("camera-active");
    elements.cameraPlaceholder.hidden = true;
    elements.cameraLiveLabel.hidden = false;
    elements.cameraLiveLabel.innerHTML = '<span class="status-dot"></span> Camera on · preparing cues';
    updateSignalQuality("warming");
    setupStage = "loading the face-tracking model";
    await getLandmarker();
    if (requestId !== cameraRequestId || sessionStartedAt === null || !cameraStream) return;
    elements.cameraLiveLabel.innerHTML = '<span class="status-dot"></span> Camera on · processed here';
    elements.cameraToggle.innerHTML = '<svg viewBox="0 0 16 16" aria-hidden="true"><rect x="2" y="4" width="8" height="8" rx="2" /><path d="m10 6 4-2v8l-4-2z" /></svg><span>Stop camera</span>';
    elements.sessionStatus.textContent = "Camera observation active";
    animationFrame = window.requestAnimationFrame(renderLoop);
  } catch (error) {
    if (requestId !== cameraRequestId) return;
    resetCameraUI();
    elements.sessionStatus.textContent = "Session in progress · camera unavailable";
    const message = `While ${setupStage}: ${describeCameraError(error)}`;
    elements.cameraError.textContent = message;
    elements.cameraError.hidden = false;
    showToast(message);
  } finally {
    if (requestId === cameraRequestId) elements.cameraToggle.disabled = false;
  }
}

function stopCamera(): void {
  resetCameraUI();
  elements.sessionStatus.textContent = sessionStartedAt ? "Session in progress · camera off" : "Session paused";
}

function notesStorageKey(): string {
  return `focusflow.educatorNotes.${currentUser?.id ?? "unavailable"}`;
}

function loadNotes(): void {
  if (!ROLE_CAPABILITIES[activeWorkspaceRole()].useNotes) {
    elements.notes.value = "";
    elements.notesSaved.textContent = "Notes are not available for this role";
    return;
  }
  try {
    const key = notesStorageKey();
    const saved = localStorage.getItem(key);
    if (saved === null && currentUser?.mode === "demo") {
      const legacyNotes = localStorage.getItem("focusflow.educatorNotes");
      if (legacyNotes !== null) localStorage.setItem(key, legacyNotes);
      elements.notes.value = legacyNotes ?? "";
    } else {
      elements.notes.value = saved ?? "";
    }
    elements.notesSaved.textContent = elements.notes.value ? "Saved on this device" : "Not saved yet";
  } catch {
    elements.notesSaved.textContent = "Local storage unavailable";
  }
}

function saveNotes(): void {
  if (!ROLE_CAPABILITIES[activeWorkspaceRole()].useNotes) return;
  elements.notesSaved.textContent = "Saving…";
  window.clearTimeout(saveTimeout);
  saveTimeout = window.setTimeout(() => {
    try {
      if (!currentUser) throw new Error("Sign in before saving notes.");
      localStorage.setItem(notesStorageKey(), elements.notes.value);
      elements.notesSaved.textContent = "Saved on this device";
    } catch {
      elements.notesSaved.textContent = "Could not save in this browser";
    }
  }, 450);
}

function clearNotes(): void {
  if (!ROLE_CAPABILITIES[activeWorkspaceRole()].useNotes) return;
  window.clearTimeout(saveTimeout);
  elements.notes.value = "";
  try {
    localStorage.removeItem(notesStorageKey());
    if (currentUser?.mode === "demo") localStorage.removeItem("focusflow.educatorNotes");
    elements.notesSaved.textContent = "Notes cleared from this device";
  } catch {
    elements.notesSaved.textContent = "Could not clear notes in this browser";
  }
}

function updateAgentSubmitState(): void {
  elements.agentSubmit.disabled =
    !agentReady ||
    agentRequestActive ||
    !elements.agentConsent.checked ||
    elements.agentContext.value.trim().length < 3;
}

function renderAgentReflection(reflection: AgentReflection): void {
  elements.agentReflection.textContent = reflection.reflection;
  elements.agentQuestion.textContent = reflection.educatorQuestion;
  elements.agentSuggestions.replaceChildren();

  for (const suggestion of reflection.suggestions) {
    const card = document.createElement("article");
    card.className = "agent-suggestion";
    const copy = document.createElement("div");
    const title = document.createElement("h3");
    title.textContent = suggestion.title;
    const detail = document.createElement("p");
    detail.textContent = suggestion.detail;
    copy.append(title, detail);

    const addButton = document.createElement("button");
    addButton.type = "button";
    addButton.textContent = "Add to notes";
    addButton.addEventListener("click", () => {
      const addition = `AI idea — ${suggestion.title}\n${suggestion.detail}`;
      elements.notes.value = elements.notes.value.trim()
        ? `${elements.notes.value.trim()}\n\n${addition}`
        : addition;
      elements.notes.dispatchEvent(new Event("input", { bubbles: true }));
      showToast("Idea added to your local notes. Review it before using.");
    });
    card.append(copy, addButton);
    elements.agentSuggestions.append(card);
  }
  elements.agentResults.hidden = false;
}

async function checkAgentAvailability(): Promise<void> {
  try {
    const response = await fetch("/api/health", { headers: { Accept: "application/json" } });
    if (!response.ok) throw new Error("AI availability check failed.");
    const status: { agentConfigured?: boolean; aiProvider?: "groq" | "openai" | null } = await response.json();
    agentReady = status.agentConfigured === true;
    const providerName = status.aiProvider === "groq" ? "Groq" : status.aiProvider === "openai" ? "OpenAI" : "your configured AI provider";
    elements.agentConsentText.textContent = `I confirm this prompt is non-identifying and I have permission to send it to ${providerName} for this request.`;
    elements.agentPrivacy.textContent = `Only this prompt is sent to ${providerName} when you submit. Camera video, camera cues, and saved notes are never sent automatically.`;
    elements.agentStatus.textContent = agentReady
      ? "AI companion ready. Nothing is sent until you submit a prompt and confirm permission."
      : "AI companion isn't configured for this deployment. The session, camera, and notes still work.";
    elements.agentStatus.dataset.state = agentReady ? "ready" : "unavailable";
  } catch {
    agentReady = false;
    elements.agentStatus.textContent = "AI companion status is unavailable. The rest of FocusFlow remains usable.";
    elements.agentStatus.dataset.state = "error";
  }
  updateAgentSubmitState();
}

async function requestAgentReflection(event: SubmitEvent): Promise<void> {
  event.preventDefault();
  if (
    !ROLE_CAPABILITIES[activeWorkspaceRole()].useCompanion ||
    !agentReady ||
    !elements.agentConsent.checked ||
    agentRequestActive
  ) return;

  agentRequestActive = true;
  elements.agentStatus.textContent = "Preparing educator ideas…";
  elements.agentStatus.dataset.state = "loading";
  elements.agentResults.hidden = true;
  updateAgentSubmitState();
  try {
    const response = await fetch("/api/agent/reflection", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({
        context: elements.agentContext.value,
        consent: elements.agentConsent.checked,
      }),
      signal: AbortSignal.timeout(30_000),
    });
    const result: AgentReflection | ApiError = await response.json();
    if (!response.ok || !("suggestions" in result)) {
      throw new Error("error" in result ? result.error : undefined);
    }
    renderAgentReflection(result);
    elements.agentStatus.textContent = "Review these optional ideas. You decide what, if anything, to use.";
    elements.agentStatus.dataset.state = "ready";
    elements.agentContext.value = "";
  } catch (error) {
    elements.agentStatus.textContent =
      error instanceof Error && error.name === "TimeoutError"
        ? "The AI request timed out. Your prompt was not saved in FocusFlow."
        : error instanceof Error && error.message
          ? error.message
          : "Couldn't reach the AI companion. Please try again.";
    elements.agentStatus.dataset.state = "error";
  } finally {
    agentRequestActive = false;
    elements.agentConsent.checked = false;
    updateAgentSubmitState();
  }
}

elements.sessionToggle.addEventListener("click", () => {
  if (sessionStartedAt === null && sessionWallClockStartedAt === null && !activeLearner()) {
    showToast("Add or select a learner before starting a session.");
    return;
  }
  if (pendingSessionRecord) {
    showToast("Save the finished session before starting another.");
    return;
  }
  setSessionActive(sessionStartedAt === null);
});
elements.sessionFinish.addEventListener("click", () => void finishSession());
elements.cameraToggle.addEventListener("click", () => {
  if (cameraStream) stopCamera();
  else void startCamera();
});
elements.globalCameraStop.addEventListener("click", stopCamera);
elements.clearNotes.addEventListener("click", clearNotes);
elements.agentContext.addEventListener("input", () => {
  elements.agentConsent.checked = false;
  updateAgentSubmitState();
});
elements.agentConsent.addEventListener("change", updateAgentSubmitState);
elements.agentForm.addEventListener("submit", (event) => void requestAgentReflection(event));
elements.authForm.addEventListener("submit", (event) => void handleAuthentication(event));
elements.demoForm.addEventListener("submit", (event) => void handleDemoAccess(event));
elements.authSwitch.addEventListener("click", () => setAuthMode(!authIsSignUp));
elements.accountSignOut.addEventListener("click", () => void handleSignOut());
elements.learnerForm.addEventListener("submit", (event) => void handleCreateLearner(event));
elements.shareForm.addEventListener("submit", (event) => void handleInviteCollaborator(event));
elements.taskForm.addEventListener("submit", (event) => void handleCreateTask(event));
elements.activeLearner.addEventListener("change", () => void handleLearnerChanged());
elements.downloadReport.addEventListener("click", downloadSessionReport);
elements.video.addEventListener("error", () => {
  elements.videoFallback.hidden = false;
});
window.addEventListener("pagehide", stopCamera);
window.addEventListener("hashchange", updateWorkspaceView);
elements.notes.addEventListener("input", saveNotes);
window.setInterval(updateTimer, 250);
updateDate();
updateWorkspaceView();
initializePointerTrail();
void initializeAccess();
