import { FaceLandmarker, FilesetResolver } from "@mediapipe/tasks-vision";
import {
  BlinkCounter,
  calculateEyeAspectRatio,
  ObservationWindow,
  PoseSmoother,
  poseFromTransformationMatrix,
} from "./signals";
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

const MODEL_URL =
  "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task";
const VISION_WASM_URL = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.35/wasm";
const elements = {
  today: document.querySelector<HTMLElement>("#today-label")!,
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
    cameraStream = await requestCameraStream();
    if (requestId !== cameraRequestId || sessionStartedAt === null) {
      cameraStream.getTracks().forEach((track) => track.stop());
      return;
    }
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
    const status: { agentConfigured?: boolean; providerLabel?: string | null } = await response.json();
    agentReady = status.agentConfigured === true;
    const providerLabel = typeof status.providerLabel === "string" ? status.providerLabel : null;
    updateProviderDisclosure(providerLabel);
    elements.agentStatus.textContent = agentReady
      ? `AI companion ready (${providerLabel ?? "configured"}). Nothing is sent until you submit a prompt and confirm permission.`
      : "AI companion isn't configured for this deployment. The session, camera, and notes still work.";
    elements.agentStatus.dataset.state = agentReady ? "ready" : "unavailable";
  } catch {
    agentReady = false;
    updateProviderDisclosure(null);
    elements.agentStatus.textContent = "AI companion status is unavailable. The rest of FocusFlow remains usable.";
    elements.agentStatus.dataset.state = "error";
  }
  updateAgentSubmitState();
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
updateDate();
loadNotes();
void checkAgentAvailability();
