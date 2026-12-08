import type { FaceLandmarker } from "@mediapipe/tasks-vision";
import {
  BlinkCounter,
  calculateEyeAspectRatio,
  ObservationWindow,
  PoseSmoother,
  poseFromTransformationMatrix,
} from "./signals";
import {
  claimLearnerShareCode,
  createLearnerProfile,
  deleteLearnerProfile,
  deleteLearnerSessionSummary,
  exportLearnerJson,
  fetchLearnerProgress,
  fetchLearners,
  getCurrentAccountUser,
  isAnyAuthConfigured,
  loginAccount,
  logoutAccount,
  registerAccount,
  revokeLearnerClinician,
  saveLearnerSessionSummary,
  type AccountLearner,
  type AccountUser,
  type ProgressData,
  type SharedClinician,
} from "./account-api";
import { clearLearnerWorkspace, showLearnerWorkspace } from "./learner-workspace";
import { isSupabaseConfigured, supabaseClient } from "./supabase";
import { clearSessionReport, openSessionReports, setReportAccess, showSessionReport } from "./session-report";
import "./style.css";

const patientOption = document.querySelector<HTMLOptionElement>("#patient-account-option")!;
patientOption.disabled = patientOption.hidden = !isSupabaseConfigured();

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

const MODEL_URL =
  "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task";
const VISION_WASM_URL = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.35/wasm";
const elements = {
  sessionToggle: document.querySelector<HTMLButtonElement>("#session-toggle")!,
  cameraToggle: document.querySelector<HTMLButtonElement>("#camera-toggle")!,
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
  agentFocus: document.querySelector<HTMLSelectElement>("#agent-focus")!,
  agentContext: document.querySelector<HTMLTextAreaElement>("#agent-context")!,
  agentCharCount: document.querySelector<HTMLElement>("#agent-char-count")!,
  agentPiiWarning: document.querySelector<HTMLElement>("#agent-pii-warning")!,
  agentConsent: document.querySelector<HTMLInputElement>("#agent-consent")!,
  agentConsentText: document.querySelector<HTMLElement>("#agent-consent-text")!,
  agentPrivacy: document.querySelector<HTMLElement>("#agent-privacy")!,
  agentSubmit: document.querySelector<HTMLButtonElement>("#agent-submit")!,
  agentStatus: document.querySelector<HTMLElement>("#agent-status")!,
  agentResults: document.querySelector<HTMLElement>("#agent-results")!,
  agentReflection: document.querySelector<HTMLElement>("#agent-reflection-text")!,
  agentSuggestions: document.querySelector<HTMLElement>("#agent-suggestions")!,
  agentQuestion: document.querySelector<HTMLElement>("#agent-question-text")!,
  agentAddReflection: document.querySelector<HTMLButtonElement>("#agent-add-reflection")!,
  agentClearResults: document.querySelector<HTMLButtonElement>("#agent-clear-results")!,
  agentStarters: Array.from(document.querySelectorAll<HTMLButtonElement>(".agent-starter")),
  accountPill: document.querySelector<HTMLAnchorElement>("#account-pill")!,
  userAvatar: document.querySelector<HTMLElement>("#user-avatar")!,
  authRoleBadge: document.querySelector<HTMLElement>("#auth-role-badge")!,
  authStatus: document.querySelector<HTMLElement>("#auth-status")!,
  authForms: document.querySelector<HTMLElement>("#auth-forms")!,
  tabLogin: document.querySelector<HTMLButtonElement>("#tab-login")!,
  tabRegister: document.querySelector<HTMLButtonElement>("#tab-register")!,
  authForm: document.querySelector<HTMLFormElement>("#auth-form")!,
  authNameWrap: document.querySelector<HTMLElement>("#auth-name-wrap")!,
  authRoleWrap: document.querySelector<HTMLElement>("#auth-role-wrap")!,
  authName: document.querySelector<HTMLInputElement>("#auth-name")!,
  authRole: document.querySelector<HTMLSelectElement>("#auth-role")!,
  authEmail: document.querySelector<HTMLInputElement>("#auth-email")!,
  authPassword: document.querySelector<HTMLInputElement>("#auth-password")!,
  authSubmit: document.querySelector<HTMLButtonElement>("#auth-submit")!,
  workspaceAccount: document.querySelector<HTMLElement>("#workspace-account")!,
  accountUserLabel: document.querySelector<HTMLElement>("#account-user-label")!,
  authLogout: document.querySelector<HTMLButtonElement>("#auth-logout")!,
  caregiverControls: document.querySelector<HTMLElement>("#caregiver-controls")!,
  clinicianControls: document.querySelector<HTMLElement>("#clinician-controls")!,
  createLearnerForm: document.querySelector<HTMLFormElement>("#create-learner-form")!,
  newLearnerCode: document.querySelector<HTMLInputElement>("#new-learner-code")!,
  claimLearnerForm: document.querySelector<HTMLFormElement>("#claim-learner-form")!,
  claimShareCode: document.querySelector<HTMLInputElement>("#claim-share-code")!,
  learnerSelect: document.querySelector<HTMLSelectElement>("#learner-select")!,
  learnerOwnerActions: document.querySelector<HTMLElement>("#learner-owner-actions")!,
  shareCodeBadge: document.querySelector<HTMLElement>("#share-code-badge")!,
  saveSessionSummary: document.querySelector<HTMLButtonElement>("#save-session-summary")!,
  exportLearner: document.querySelector<HTMLButtonElement>("#export-learner")!,
  deleteLearner: document.querySelector<HTMLButtonElement>("#delete-learner")!,
  sharedCliniciansWrap: document.querySelector<HTMLElement>("#shared-clinicians-wrap")!,
  progressPanel: document.querySelector<HTMLElement>("#progress-panel")!,
  progressDisclaimer: document.querySelector<HTMLElement>("#progress-disclaimer")!,
  progressTotalSessions: document.querySelector<HTMLElement>("#progress-total-sessions")!,
  progressAvgDuration: document.querySelector<HTMLElement>("#progress-avg-duration")!,
  progressAvgSteady: document.querySelector<HTMLElement>("#progress-avg-steady")!,
  progressAvgBlinks: document.querySelector<HTMLElement>("#progress-avg-blinks")!,
  progressSessionsList: document.querySelector<HTMLElement>("#progress-sessions-list")!,
  toast: document.querySelector<HTMLElement>("#toast")!,
};

let landmarker: FaceLandmarker | null = null;
let landmarkerPromise: Promise<FaceLandmarker> | null = null;
let cameraStream: MediaStream | null = null;
let cameraRequestId = 0;
let animationFrame = 0;
let sessionStartedAt: number | null = null;
let sessionElapsedMs = 0;
let recordedSignalQuality: "idle" | "warming" | "limited" | "steady" = "idle";
let lastVideoTime = -1;
let toastTimeout = 0;
let saveTimeout = 0;
let blinkCounter = new BlinkCounter();
let observations = new ObservationWindow();
let poseSmoother = new PoseSmoother();
let agentReady = false;
let agentRequestActive = false;
let authConfigured = false;
let authMode: "login" | "register" = "login";
let currentUser: AccountUser | null = null;
let learnersCache: AccountLearner[] = [];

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
    sessionStartedAt = performance.now();
    elements.sessionToggle.innerHTML = '<span class="button-icon" aria-hidden="true">Ⅱ</span><span>Pause session</span>';
    elements.sessionStatus.textContent = "Session in progress";
    elements.sessionToggle.classList.add("button-stop");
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
  updateTimer();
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
  if (quality !== "idle") recordedSignalQuality = quality;
  elements.quality.textContent = labels[quality];
  elements.qualityBadge.dataset.quality = quality;
}

function updateObservations(result: ReturnType<FaceLandmarker["detectForVideo"]>, timestamp: number): void {
  const matrix = result.facialTransformationMatrixes?.[0]?.data;
  const pose = poseSmoother.add(matrix ? poseFromTransformationMatrix(matrix) : null);
  observations.addPose(pose, timestamp);

  if (!pose) {
    blinkCounter.addSample(null, timestamp);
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
  const duration = blinkCounter.averageBlinkDurationMs;
  const frequency = blinkCounter.blinksPerObservedMinute;
  const eyeMeasurements = [
    ear === null ? null : `EAR ${ear.toFixed(2)}`,
    duration === null ? null : `Approx. ${duration} ms per blink`,
    frequency === null ? null : `Approx. ${frequency} blinks/min`,
  ].filter(Boolean);
  elements.blinkDetail.textContent = blinkCounter.isCalibrating
    ? "Learning a brief eye baseline"
    : eyeMeasurements.join(" · ") || "Try a clearer, front-facing view";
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
      const { FaceLandmarker, FilesetResolver } = await import("@mediapipe/tasks-vision");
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
  elements.cameraToggle.disabled = false;
  elements.video.srcObject = null;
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

async function requestCameraStream(): Promise<MediaStream> {
  try {
    return await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: {
        facingMode: { ideal: "user" },
        width: { ideal: 640 },
        height: { ideal: 480 },
      },
    });
  } catch (error) {
    if (error instanceof DOMException && (error.name === "OverconstrainedError" || error.name === "NotFoundError")) {
      return await navigator.mediaDevices.getUserMedia({ audio: false, video: true });
    }
    throw error;
  }
}

async function startCamera(): Promise<void> {
  if (sessionStartedAt === null) {
    showToast("Start or resume the session before enabling the camera.");
    return;
  }
  if (!window.isSecureContext) {
    showToast("Camera access requires HTTPS (or localhost). You can still take notes.");
    return;
  }
  if (!navigator.mediaDevices?.getUserMedia) {
    showToast("Camera access isn't available in this browser. You can still take notes.");
    return;
  }

  const requestId = ++cameraRequestId;
  elements.cameraToggle.disabled = true;
  elements.cameraToggle.querySelector("span")!.textContent = "Connecting…";
  try {
    blinkCounter = new BlinkCounter();
    observations = new ObservationWindow();
    lastVideoTime = -1;
    const stream = await requestCameraStream();
    if (requestId !== cameraRequestId || sessionStartedAt === null) {
      stream.getTracks().forEach((track) => track.stop());
      return;
    }
    cameraStream = stream;
    elements.video.muted = true;
    elements.video.playsInline = true;
    elements.video.srcObject = cameraStream;
    elements.cameraStage.classList.add("camera-active");
    elements.cameraPlaceholder.hidden = true;
    elements.cameraLiveLabel.hidden = false;
    elements.cameraLiveLabel.innerHTML = '<span class="status-dot"></span> Camera on · preparing cues';
    await elements.video.play();
    if (requestId !== cameraRequestId || sessionStartedAt === null) return;
    updateSignalQuality("warming");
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
    const message = error instanceof Error ? error.message : "Camera setup failed.";
    if (error instanceof DOMException && error.name === "NotAllowedError") {
      showToast("Camera permission was declined. You can continue without it.");
    } else if (error instanceof DOMException && error.name === "NotReadableError") {
      showToast("Camera is busy in another app. Close it there and try again.");
    } else {
      showToast(`Couldn't start camera observation. ${message}`);
    }
  } finally {
    if (requestId === cameraRequestId) elements.cameraToggle.disabled = false;
  }
}

function stopCamera(): void {
  resetCameraUI();
  elements.sessionStatus.textContent = sessionStartedAt ? "Session in progress · camera off" : "Session paused";
}

function loadNotes(): void {
  try {
    elements.notes.value = localStorage.getItem("focusflow.educatorNotes") ?? "";
    elements.notesSaved.textContent = elements.notes.value ? "Saved on this device" : "Not saved yet";
  } catch {
    elements.notesSaved.textContent = "Local storage unavailable";
  }
}

function saveNotes(): void {
  elements.notesSaved.textContent = "Saving…";
  window.clearTimeout(saveTimeout);
  saveTimeout = window.setTimeout(() => {
    try {
      localStorage.setItem("focusflow.educatorNotes", elements.notes.value);
      elements.notesSaved.textContent = "Saved on this device";
    } catch {
      elements.notesSaved.textContent = "Could not save in this browser";
    }
  }, 450);
}

function clearNotes(): void {
  window.clearTimeout(saveTimeout);
  elements.notes.value = "";
  try {
    localStorage.removeItem("focusflow.educatorNotes");
    elements.notesSaved.textContent = "Notes cleared from this device";
  } catch {
    elements.notesSaved.textContent = "Could not clear notes in this browser";
  }
}

const EMAIL_PATTERN = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/i;
const PHONE_PATTERN = /(?:\+?\d{1,3}[\s.-]?)?(?:\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4})\b/;

function hasObviousIdentifier(text: string): boolean {
  return EMAIL_PATTERN.test(text) || PHONE_PATTERN.test(text);
}

function appendToLocalNotes(addition: string, toastMessage: string): void {
  elements.notes.value = elements.notes.value.trim()
    ? `${elements.notes.value.trim()}\n\n${addition}`
    : addition;
  elements.notes.dispatchEvent(new Event("input", { bubbles: true }));
  showToast(toastMessage);
}

function updateAgentSubmitState(): void {
  const raw = elements.agentContext.value;
  const trimmed = raw.trim();
  const hasPii = hasObviousIdentifier(trimmed);
  elements.agentCharCount.textContent = `${raw.length} / 1500`;
  elements.agentPiiWarning.hidden = !hasPii;
  elements.agentSubmit.disabled =
    !agentReady ||
    agentRequestActive ||
    !elements.agentConsent.checked ||
    trimmed.length < 3 ||
    hasPii;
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
      appendToLocalNotes(
        `AI idea — ${suggestion.title}\n${suggestion.detail}`,
        "Idea added to your local notes. Review it before using.",
      );
      addButton.textContent = "Added ✓";
    });
    card.append(copy, addButton);
    elements.agentSuggestions.append(card);
  }
  elements.agentResults.hidden = false;
}

function updateProviderDisclosure(providerLabel: string | null): void {
  const target = providerLabel ?? "the configured AI provider";
  elements.agentConsentText.textContent = `I confirm this prompt is non-identifying and I have permission to send it to ${target} for this request.`;
  elements.agentPrivacy.textContent = `Only this prompt is sent to ${target} when you submit. Camera video, camera cues, and saved notes are never sent automatically.`;
}

async function checkAgentAvailability(): Promise<void> {
  try {
    const response = await fetch("/api/health", { headers: { Accept: "application/json" } });
    if (!response.ok) throw new Error("AI availability check failed.");
    const status: { agentConfigured?: boolean; providerLabel?: string | null; authConfigured?: boolean } =
      await response.json();
    agentReady = status.agentConfigured === true;
    authConfigured = isAnyAuthConfigured(status.authConfigured === true);
    const providerLabel = typeof status.providerLabel === "string" ? status.providerLabel : null;
    updateProviderDisclosure(providerLabel);
    elements.agentStatus.textContent = agentReady
      ? `AI companion ready (${providerLabel ?? "configured"}). Nothing is sent until you submit a prompt and confirm permission.`
      : "AI companion isn't configured for this deployment. The session, camera, and notes still work.";
    elements.agentStatus.dataset.state = agentReady ? "ready" : "unavailable";
  } catch {
    agentReady = false;
    authConfigured = isAnyAuthConfigured(false);
    updateProviderDisclosure(null);
    elements.agentStatus.textContent = "AI companion status is unavailable. The rest of FocusFlow remains usable.";
    elements.agentStatus.dataset.state = "error";
  }
  updateAgentSubmitState();
  void refreshAccountState();
}

async function requestAgentReflection(event: SubmitEvent): Promise<void> {
  event.preventDefault();
  if (!agentReady || !elements.agentConsent.checked || agentRequestActive) return;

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
        focusArea: elements.agentFocus.value,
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

function setAuthMode(mode: "login" | "register"): void {
  authMode = mode;
  const isRegister = mode === "register";
  elements.tabLogin.classList.toggle("auth-tab-active", !isRegister);
  elements.tabRegister.classList.toggle("auth-tab-active", isRegister);
  elements.tabLogin.setAttribute("aria-pressed", String(!isRegister));
  elements.tabRegister.setAttribute("aria-pressed", String(isRegister));
  elements.authPassword.minLength = isRegister ? 8 : 0;
  document.getElementById("password-hint")!.hidden = !isRegister;
  if (isRegister) elements.authPassword.setAttribute("aria-describedby", "password-hint");
  else elements.authPassword.removeAttribute("aria-describedby");
  elements.authNameWrap.hidden = !isRegister;
  elements.authRoleWrap.hidden = !isRegister;
  elements.authName.required = isRegister;
  elements.authPassword.autocomplete = isRegister ? "new-password" : "current-password";
  elements.authSubmit.textContent = isRegister ? "Create account" : "Sign in";
}

function renderProgress(progress: ProgressData, learner: AccountLearner, sharedClinicians: SharedClinician[] | null): void {
  elements.progressPanel.hidden = false;
  elements.progressDisclaimer.textContent = progress.disclaimer;
  elements.progressTotalSessions.textContent = String(progress.totalSessions);
  elements.progressAvgDuration.textContent = formatTime(progress.averageDurationSeconds);
  elements.progressAvgSteady.textContent = formatTime(progress.averageSteadyForwardSeconds);
  elements.progressAvgBlinks.textContent =
    progress.averageBlinkCount === null ? "—" : String(progress.averageBlinkCount);

  const isOwner = learner.accessRole === "owner";
  elements.learnerOwnerActions.hidden = !isOwner;
  elements.shareCodeBadge.textContent = `Share code: ${learner.shareCode}`;
  copyShareCode.onclick = async () => {
    try {
      await navigator.clipboard.writeText(learner.shareCode);
      showToast("Share code copied.");
    } catch {
      showToast("Could not copy. Select the share code to copy it.");
    }
  };

  elements.sharedCliniciansWrap.replaceChildren();
  if (isOwner && sharedClinicians && sharedClinicians.length > 0) {
    elements.sharedCliniciansWrap.hidden = false;
    const label = document.createElement("span");
    label.className = "tile-label";
    label.textContent = "SHARED WITH CLINICIAN";
    elements.sharedCliniciansWrap.append(label);
    for (const c of sharedClinicians) {
      const row = document.createElement("div");
      row.className = "shared-clinician-row";
      const info = document.createElement("span");
      info.textContent = `${c.name} (${c.email})`;
      const revokeBtn = document.createElement("button");
      revokeBtn.type = "button";
      revokeBtn.className = "agent-secondary-action";
      revokeBtn.textContent = "Revoke";
      revokeBtn.addEventListener("click", async () => {
        if (await revokeLearnerClinician(learner.id, c.clinicianUserId)) {
          showToast("Clinician access revoked.");
          await loadSelectedLearnerProgress();
        }
      });
      row.append(info, revokeBtn);
      elements.sharedCliniciansWrap.append(row);
    }
  } else {
    elements.sharedCliniciansWrap.hidden = true;
  }

  elements.progressSessionsList.replaceChildren();
  if (progress.recentSessions.length === 0) {
    const empty = document.createElement("p");
    empty.className = "agent-status";
    empty.textContent = isOwner
      ? "No saved sessions yet. Start a session, then select Save session summary."
      : "No session summaries have been shared for this learner yet.";
    elements.progressSessionsList.append(empty);
    return;
  }

  for (const s of progress.recentSessions) {
    const item = document.createElement("article");
    item.className = "progress-session-item";
    const meta = document.createElement("div");
    meta.className = "progress-session-meta";
    const date = document.createElement("time");
    date.dateTime = s.createdAt;
    date.textContent = new Date(s.createdAt).toLocaleString(undefined, {
      month: "short", day: "numeric", year: "numeric", hour: "2-digit", minute: "2-digit",
    });
    const blinks = s.approximateBlinkCount === null ? "Unavailable" : String(s.approximateBlinkCount);
    const details = document.createElement("dl");
    details.className = "session-details";
    for (const [label, value] of [
      ["Duration", formatTime(s.durationSeconds)],
      ["Forward-facing time", formatTime(s.steadyForwardSeconds)],
      ["Approx. blinks", blinks],
      ["Camera signal", { idle: "Camera off", warming: "Calibrating", limited: "Limited", steady: "Steady" }[s.signalQuality] ?? s.signalQuality],
    ]) {
      const field = document.createElement("div");
      const term = document.createElement("dt");
      term.textContent = label;
      const description = document.createElement("dd");
      description.textContent = value;
      field.append(term, description);
      details.append(field);
    }
    meta.append(date, details);
    item.append(meta);
    if (s.notes) {
      const notesP = document.createElement("p");
      notesP.textContent = s.notes;
      item.append(notesP);
    }
    if (isOwner) {
      const delBtn = document.createElement("button");
      delBtn.type = "button";
      delBtn.className = "agent-secondary-action";
      delBtn.textContent = "Delete";
      delBtn.addEventListener("click", async () => {
        if (await deleteLearnerSessionSummary(s.id)) {
          showToast("Session summary deleted.");
          await loadSelectedLearnerProgress();
        }
      });
      item.append(delBtn);
    }
    elements.progressSessionsList.append(item);
  }
}

async function loadSelectedLearnerProgress(): Promise<void> {
  const learnerId = elements.learnerSelect.value;
  const user = currentUser;
  clearSessionReport();
  elements.progressPanel.hidden = true;
  elements.learnerOwnerActions.hidden = true;
  copyShareCode.onclick = null;
  elements.sharedCliniciansWrap.hidden = true;
  if (!learnerId || !user) {
    clearLearnerWorkspace();
    return;
  }
  try {
    const data = await fetchLearnerProgress(user, learnerId);
    if (currentUser?.id !== user.id || elements.learnerSelect.value !== learnerId) return;
    renderProgress(data.progress, data.learner, data.sharedClinicians);
    showLearnerWorkspace(user, data.learner);
    showSessionReport(`Learner ${data.learner.learnerCode}`, data.progress.recentSessions);
  } catch (error) {
    if (currentUser?.id !== user.id || elements.learnerSelect.value !== learnerId) return;
    clearLearnerWorkspace();
    elements.progressPanel.hidden = true;
    elements.authStatus.textContent = error instanceof Error ? error.message : "Could not load progress.";
    elements.authStatus.dataset.state = "error";
  }
}

async function loadLearners(): Promise<void> {
  const user = currentUser;
  if (!user) return;
  try {
    const learners = await fetchLearners(user);
    if (currentUser !== user) return;
    learnersCache = learners;
  } catch (error) {
    if (currentUser !== user) return;
    elements.authStatus.textContent = error instanceof Error ? error.message : "Could not load learners.";
    elements.authStatus.dataset.state = "error";
    return;
  }
  const previous = elements.learnerSelect.value;
  elements.learnerSelect.replaceChildren();
  if (learnersCache.length === 0) {
    const opt = document.createElement("option");
    opt.value = "";
    opt.textContent =
      currentUser?.role === "clinician"
        ? "No linked learners yet — enter a share code above"
        : "No learners yet — add a learner code above";
    elements.learnerSelect.append(opt);
  } else {
    for (const learner of learnersCache) {
      const opt = document.createElement("option");
      opt.value = learner.id;
      opt.textContent = `${learner.learnerCode} (${learner.accessRole === "owner" ? "Owned" : "Shared"})`;
      elements.learnerSelect.append(opt);
    }
    if (previous && learnersCache.some((l) => l.id === previous)) {
      elements.learnerSelect.value = previous;
    }
  }
  if (elements.learnerSelect.value !== previous) {
    clearLearnerWorkspace();
    learnerManagement.open = false;
    resetLearnerSession();
  }
  await loadSelectedLearnerProgress();
}

const workspaceCards = document.querySelector<HTMLElement>("#workspace-cards")!;
const accountsCard = document.querySelector<HTMLElement>("#accounts-card")!;
const workspaceIntro = document.querySelector<HTMLElement>("#workspace-intro")!;
const accountsTitle = document.querySelector<HTMLElement>("#accounts-title")!;
const sessionCard = document.querySelector<HTMLElement>("#learning-session")!;
const workspaceTitle = document.querySelector<HTMLElement>("#workspace-title")!;
const workspaceCopy = document.querySelector<HTMLElement>("#workspace-copy")!;
const workspacePrivacy = document.querySelector<HTMLElement>("#workspace-privacy")!;
const signInPanel = document.querySelector<HTMLElement>("#sign-in")!;
const signInStatus = document.querySelector<HTMLElement>("#sign-in-status")!;
const activitiesStatus = document.querySelector<HTMLElement>("#activities-status")!;
const activitiesGuest = document.querySelector<HTMLElement>("#activities-guest")!;
const learnerManagement = document.querySelector<HTMLDetailsElement>("#learner-management")!;
const copyShareCode = document.querySelector<HTMLButtonElement>("#copy-share-code")!;
const learnerWorkspace = document.querySelector<HTMLElement>("#learner-workspace")!;
const mainWorkspaceLink = document.querySelector<HTMLAnchorElement>("#primary-workspace-link")!;
const secondWorkspaceLink = document.querySelector<HTMLAnchorElement>("#secondary-workspace-link")!;
const sessionNavigation = document.querySelector<HTMLAnchorElement>("#session-nav")!;

const welcomePanel = document.querySelector<HTMLElement>("#welcome-panel")!;
const sessionWorkspace = document.querySelector<HTMLElement>("#session-workspace")!;
const reportPanel = document.querySelector<HTMLElement>("#reports")!;
const viewLinks = document.querySelectorAll<HTMLAnchorElement>("[data-workspace-view]");

function updateWorkspaceView(): void {
  const hash = window.location.hash;
  const view = hash === "#reports" ? "reports"
    : hash === "#accounts-card" || (hash === "#sign-in" && currentUser) ? "activities"
    : hash === "#sign-in" ? "sign-in"
    : hash === "#learning-session" && currentUser?.role !== "clinician" ? "session"
    : "home";
  if (sessionWorkspace.dataset.view === "session" && view !== "session" && (cameraStream || elements.cameraToggle.disabled)) stopCamera();
  const home = view === "home";
  workspaceIntro.dataset.view = view;
  welcomePanel.hidden = !home;
  accountsCard.hidden = view !== "activities";
  signInPanel.hidden = view !== "sign-in";
  activitiesGuest.hidden = Boolean(currentUser);
  // The signed-in account panel shares the session container and is the only card shown in Activities.
  sessionWorkspace.hidden = view !== "session" && !(view === "activities" && currentUser);
  sessionWorkspace.dataset.view = view;
  reportPanel.hidden = view !== "reports";
  if (view === "reports") openSessionReports();
  for (const link of viewLinks) {
    if (link.dataset.workspaceView === view) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }
}

window.addEventListener("hashchange", () => {
  updateWorkspaceView();
  const target = document.getElementById(window.location.hash.slice(1));
  const destination = target?.tabIndex === -1 && !target.hidden ? target : document.getElementById("workspace");
  destination?.focus({ preventScroll: true });
  destination?.scrollIntoView({ block: "start", behavior: "instant" });
  if (window.location.hash === "#reports" && currentUser) void loadSelectedLearnerProgress();
});
updateWorkspaceView();

function renderWorkspace(user: AccountUser | null): void {
  const role = user?.role;
  const clinician = role === "clinician";
  const child = role === "patient";
  const view = {
    patient: {
      title: "Let’s play!",
      copy: "Pick your learner code to play Shape Match or read a note from your care team.",
      action: "Find my activities",
    },
    clinician: {
      title: "Clinician dashboard",
      copy: "Review a shared learner’s recent sessions and send a suggestion for their next activity.",
      action: "Review shared learners",
    },
    caregiver: {
      title: "Caregiver dashboard",
      copy: "Choose a learner to start a session, see progress, or read guidance.",
      action: "Choose a learner",
    },
    guest: {
      title: "Small steps for learning",
      copy: "A shared space for activities, progress notes, and guidance from your care team.",
      action: "Try a session",
    },
  }[role ?? "guest"];
  workspaceTitle.textContent = view.title;
  workspaceCopy.textContent = view.copy;
  mainWorkspaceLink.textContent = view.action;
  mainWorkspaceLink.href = user ? "#accounts-card" : "#learning-session";
  elements.accountPill.href = user ? "#accounts-card" : "#sign-in";
  (user ? activitiesStatus : signInStatus).append(elements.authStatus);
  workspaceIntro.dataset.role = role ?? "guest";
  workspacePrivacy.hidden = clinician;
  if (clinician) learnerWorkspace.before(elements.progressPanel);
  else learnerWorkspace.after(elements.progressPanel);
  secondWorkspaceLink.hidden = !user || clinician;
  sessionNavigation.hidden = clinician;
  sessionCard.hidden = clinician;
  for (const title of ["observations-title", "notes-title", "agent-title"]) {
    document.getElementById(title)?.closest("section")?.toggleAttribute(
      "hidden", clinician || (child && title !== "observations-title"),
    );
  }
  if (user && workspaceCards.firstElementChild !== accountsCard) workspaceCards.prepend(accountsCard);
  if (!user && accountsCard.parentElement !== workspaceIntro) workspaceIntro.append(accountsCard);
  workspaceIntro.classList.toggle("workspace-intro-signed-in", Boolean(user));
  accountsTitle.textContent = clinician ? "Shared learners" : child ? "My activities" : user ? "Learners & progress" : "Activities";
  setReportAccess(Boolean(user));
  updateWorkspaceView();
}

let accountRefreshVersion = 0;

function clearAccountData(): void {
  clearLearnerWorkspace();
  clearSessionReport();
  resetLearnerSession();
  learnersCache = [];
  elements.learnerSelect.replaceChildren();
  elements.progressSessionsList.replaceChildren();
  elements.sharedCliniciansWrap.replaceChildren();
  elements.progressPanel.hidden = true;
  elements.learnerOwnerActions.hidden = true;
  elements.sharedCliniciansWrap.hidden = true;
  copyShareCode.onclick = null;
  learnerManagement.open = false;
}

function showSignedOutAccount(): void {
  currentUser = null;
  renderWorkspace(null);
  elements.authForms.hidden = !authConfigured;
  elements.workspaceAccount.hidden = true;
  elements.accountPill.textContent = authConfigured ? "Sign in" : "Local only";
  elements.userAvatar.textContent = "E";
  elements.authRoleBadge.textContent = "No video saved";
  elements.authStatus.textContent = authConfigured
    ? "Sign in or create an account to save activities and see shared progress."
    : "Cloud accounts are unavailable because this deployment has no account service configured. Local sessions, camera, and notes are available.";
  elements.authStatus.dataset.state = authConfigured ? "ready" : "unavailable";
}

async function refreshAccountState(): Promise<void> {
  const version = ++accountRefreshVersion;
  if (!authConfigured) {
    if (currentUser) clearAccountData();
    showSignedOutAccount();
    return;
  }

  try {
    const user = await getCurrentAccountUser();
    if (version !== accountRefreshVersion) return;
    if (currentUser?.id !== user?.id) clearAccountData();
    if (!user) {
      showSignedOutAccount();
      return;
    }
    currentUser = user;
    if (window.location.hash === "#sign-in") window.location.hash = "accounts-card";
    renderWorkspace(user);

    elements.authForms.hidden = true;
    elements.workspaceAccount.hidden = false;
    const roleLabel = { clinician: "Clinician", caregiver: "Caregiver", patient: "Child" }[currentUser.role];
    elements.accountPill.textContent = `${currentUser.name} (${roleLabel})`;
    elements.userAvatar.textContent = currentUser.name.slice(0, 1).toUpperCase();
    elements.authRoleBadge.textContent = `${roleLabel} · No video saved`;
    elements.accountUserLabel.textContent = `Signed in as ${currentUser.name} (${roleLabel})`;
    elements.caregiverControls.hidden = currentUser.role === "clinician";
    elements.clinicianControls.hidden = currentUser.role !== "clinician";
    elements.authStatus.textContent =
      currentUser.role === "clinician"
        ? "Use a caregiver’s share code to add a learner."
        : currentUser.role === "patient"
          ? "Pick a learner code. Ask your caregiver if you need help."
          : "Use a learner code instead of a real name when creating a profile.";
    elements.authStatus.dataset.state = "ready";
    await loadLearners();
  } catch {
    if (version !== accountRefreshVersion) return;
    elements.authForms.hidden = currentUser !== null;
    elements.authStatus.textContent = "Account service is temporarily unavailable. Try signing in again.";
    elements.authStatus.dataset.state = "error";
  }
}

supabaseClient?.auth.onAuthStateChange((event) => {
  if (event !== "SIGNED_OUT") return;
  accountRefreshVersion += 1;
  clearAccountData();
  showSignedOutAccount();
});

const passwordVisibility = document.querySelector<HTMLButtonElement>("#password-visibility")!;
passwordVisibility.addEventListener("click", () => {
  const reveal = elements.authPassword.type === "password";
  elements.authPassword.type = reveal ? "text" : "password";
  passwordVisibility.textContent = reveal ? "Hide" : "Show";
  passwordVisibility.setAttribute("aria-label", reveal ? "Hide password" : "Show password");
});

elements.tabLogin.addEventListener("click", () => setAuthMode("login"));
elements.tabRegister.addEventListener("click", () => setAuthMode("register"));
elements.authForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (elements.authSubmit.disabled) return;
  elements.authSubmit.disabled = true;
  try {
    const result =
      authMode === "register"
        ? await registerAccount({
            name: elements.authName.value,
            role: elements.authRole.value as AccountUser["role"],
            email: elements.authEmail.value,
            password: elements.authPassword.value,
          })
        : await loginAccount({
            email: elements.authEmail.value,
            password: elements.authPassword.value,
          });
    if (!result.ok) {
      elements.authStatus.textContent = result.error ?? "Authentication failed.";
      elements.authStatus.dataset.state = "error";
      return;
    }
    elements.authPassword.value = "";
    elements.authPassword.type = "password";
    passwordVisibility.textContent = "Show";
    passwordVisibility.setAttribute("aria-label", "Show password");
    if ("message" in result && typeof result.message === "string" && result.message) {
      elements.authStatus.textContent = result.message;
      elements.authStatus.dataset.state = "ready";
      return;
    }
    await refreshAccountState();
  } catch {
    elements.authStatus.textContent = "Could not reach the account service. Try again.";
    elements.authStatus.dataset.state = "error";
  } finally {
    elements.authSubmit.disabled = false;
  }
});

elements.authLogout.addEventListener("click", async () => {
  elements.authLogout.disabled = true;
  try {
    await logoutAccount();
    await refreshAccountState();
  } catch {
    elements.authStatus.textContent = "Could not sign out. Try again.";
    elements.authStatus.dataset.state = "error";
  } finally {
    elements.authLogout.disabled = false;
  }
});

elements.createLearnerForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!currentUser) return;
  const result = await createLearnerProfile(currentUser, elements.newLearnerCode.value);
  if (!result.ok) {
    showToast(result.error ?? "Could not add learner.");
    return;
  }
  elements.newLearnerCode.value = "";
  showToast("Learner code added.");
  await loadLearners();
});

elements.claimLearnerForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const result = await claimLearnerShareCode(elements.claimShareCode.value);
  if (!result.ok) {
    showToast(result.error ?? "Could not link learner.");
    return;
  }
  elements.claimShareCode.value = "";
  showToast("Learner linked to your clinician view.");
  await loadLearners();
});

function resetLearnerSession(): void {
  sessionStartedAt = null;
  sessionElapsedMs = 0;
  recordedSignalQuality = "idle";
  blinkCounter = new BlinkCounter();
  observations = new ObservationWindow();
  poseSmoother = new PoseSmoother();
  setSessionActive(false);
  elements.timer.textContent = "00:00";
}

elements.learnerSelect.addEventListener("change", () => {
  learnerManagement.open = false;
  clearLearnerWorkspace();
  resetLearnerSession();
  void loadSelectedLearnerProgress();
});

elements.saveSessionSummary.addEventListener("click", async () => {
  const learnerId = elements.learnerSelect.value;
  if (!learnerId || !currentUser || elements.saveSessionSummary.disabled) return;
  const activeMs = sessionStartedAt !== null ? performance.now() - sessionStartedAt : 0;
  const durationSeconds = Math.max(0, Math.round((sessionElapsedMs + activeMs) / 1_000));
  if (durationSeconds === 0) {
    showToast("Start a session with this learner before saving a summary.");
    return;
  }
  const steadyForwardSeconds = Math.min(durationSeconds, observations.steadyDurationSeconds);
  const approximateBlinkCount = blinkCounter.hasEyeSamples ? blinkCounter.blinkCount : null;
  const signalQuality = recordedSignalQuality;

  const user = currentUser;
  elements.saveSessionSummary.disabled = true;
  try {
    const result = await saveLearnerSessionSummary(user, learnerId, {
      durationSeconds,
      steadyForwardSeconds,
      approximateBlinkCount,
      signalQuality,
      notes: "",
    });
    if (currentUser?.id !== user.id || elements.learnerSelect.value !== learnerId) return;
    if (!result.ok) {
      showToast(result.error ?? "Could not save session summary.");
      return;
    }
    resetLearnerSession();
    showToast("Session summary saved.");
    await loadSelectedLearnerProgress();
  } catch {
    showToast("Could not save session summary. Try again.");
  } finally {
    elements.saveSessionSummary.disabled = false;
  }
});

elements.exportLearner.addEventListener("click", async () => {
  const learnerId = elements.learnerSelect.value;
  if (!learnerId || !currentUser) return;
  const exported = await exportLearnerJson(currentUser, learnerId);
  if (!exported) return;
  const blob = new Blob([exported], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `focusflow-learner-${learnerId.slice(0, 8)}.json`;
  link.click();
  URL.revokeObjectURL(url);
});

elements.deleteLearner.addEventListener("click", async () => {
  const learnerId = elements.learnerSelect.value;
  if (!learnerId) return;
  if (!window.confirm("Delete this learner and their saved sessions, activities, and guidance?")) return;
  if (await deleteLearnerProfile(learnerId)) {
    showToast("Learner and saved summaries deleted.");
    await loadLearners();
  }
});

elements.sessionToggle.addEventListener("click", () => {
  setSessionActive(sessionStartedAt === null);
});
elements.cameraToggle.addEventListener("click", () => {
  if (cameraStream) stopCamera();
  else void startCamera();
});
elements.clearNotes.addEventListener("click", clearNotes);
elements.agentContext.addEventListener("input", () => {
  elements.agentConsent.checked = false;
  updateAgentSubmitState();
});
elements.agentConsent.addEventListener("change", updateAgentSubmitState);
elements.agentForm.addEventListener("submit", (event) => void requestAgentReflection(event));
for (const starter of elements.agentStarters) {
  starter.addEventListener("click", () => {
    const promptText = starter.dataset.prompt ?? "";
    const focus = starter.dataset.focus ?? "general";
    elements.agentContext.value = promptText;
    elements.agentFocus.value = focus;
    elements.agentConsent.checked = false;
    updateAgentSubmitState();
    elements.agentContext.focus();
  });
}
elements.agentAddReflection.addEventListener("click", () => {
  const reflection = elements.agentReflection.textContent?.trim();
  const question = elements.agentQuestion.textContent?.trim();
  if (!reflection) return;
  const text = question ? `AI reflection: ${reflection}\nQuestion: ${question}` : `AI reflection: ${reflection}`;
  appendToLocalNotes(text, "Reflection added to your local notes.");
});
elements.agentClearResults.addEventListener("click", () => {
  elements.agentResults.hidden = true;
  elements.agentSuggestions.replaceChildren();
  elements.agentReflection.textContent = "";
  elements.agentQuestion.textContent = "";
});
elements.video.addEventListener("error", () => {
  elements.videoFallback.hidden = false;
});
window.addEventListener("pagehide", stopCamera);
elements.notes.addEventListener("input", saveNotes);
window.setInterval(updateTimer, 250);
loadNotes();
void checkAgentAvailability();


if (import.meta.env.PROD && "serviceWorker" in navigator) {
  void navigator.serviceWorker.register("/service-worker.js").catch(() => {
    // The browser can still open FocusFlow if service workers are unavailable.
  });
}
