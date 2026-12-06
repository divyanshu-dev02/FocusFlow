import type { AccountLearner, AccountUser } from "./account-api";
import { supabaseClient } from "./supabase";

const panel = document.querySelector<HTMLElement>("#learner-workspace")!;
const status = document.querySelector<HTMLElement>("#learner-workspace-status")!;
const guidanceList = document.querySelector<HTMLElement>("#learner-guidance-list")!;
const guidanceForm = document.querySelector<HTMLFormElement>("#learner-guidance-form")!;
const guidanceInput = document.querySelector<HTMLTextAreaElement>("#learner-guidance-input")!;
const activity = document.querySelector<HTMLElement>("#learner-activity")!;
const activityStart = document.querySelector<HTMLButtonElement>("#activity-start")!;
const activityStop = document.querySelector<HTMLButtonElement>("#activity-stop")!;
const activitySave = document.querySelector<HTMLButtonElement>("#activity-save")!;
const activityPrompt = document.querySelector<HTMLElement>("#activity-prompt")!;
const activityOptions = document.querySelector<HTMLElement>("#activity-options")!;
const activityRounds = document.querySelector<HTMLProgressElement>("#activity-rounds")!;
const guidanceHeading = document.querySelector<HTMLElement>("#guidance-heading")!;
const activityCount = document.querySelector<HTMLElement>("#activity-count")!;

const symbols = ["Star", "Circle", "Triangle"] as const;
const rounds = [0, 2, 1] as const;
let selection: { user: AccountUser; learner: AccountLearner } | undefined;
let round = 0;
let completionId: string | undefined;

function resetActivity(): void {
  round = 0;
  completionId = undefined;
  activityStart.hidden = false;
  activityStop.hidden = true;
  activityRounds.hidden = true;
  activityRounds.value = 0;
  activitySave.hidden = true;
  activitySave.disabled = false;
  activityOptions.replaceChildren();
  activityPrompt.textContent = "";
}

export function clearLearnerWorkspace(): void {
  selection = undefined;
  panel.hidden = true;
  guidanceForm.reset();
  guidanceList.replaceChildren();
  activityCount.textContent = "";
  resetActivity();
}

async function loadWorkspace(current: NonNullable<typeof selection>): Promise<void> {
  if (!supabaseClient) return;
  const { learner } = current;
  const [guidanceResult, completionResult] = await Promise.all([
    supabaseClient.from("clinician_guidance").select("guidance, created_at")
      .eq("learner_id", learner.id).order("created_at", { ascending: false }).limit(20),
    supabaseClient.from("activity_completions").select("id", { count: "exact", head: true })
      .eq("learner_id", learner.id),
  ]);
  if (selection !== current) return;
  if (guidanceResult.error || completionResult.error) {
    status.textContent = "The activity and guidance services could not be loaded.";
    return;
  }
  activityCount.textContent = `Matching activities completed: ${completionResult.count ?? 0}`;
  guidanceList.replaceChildren();
  for (const entry of guidanceResult.data ?? []) {
    const item = document.createElement("li");
    const date = document.createElement("time");
    date.dateTime = entry.created_at;
    date.textContent = new Date(entry.created_at).toLocaleDateString();
    const copy = document.createElement("p");
    copy.textContent = entry.guidance;
    item.append(date, copy);
    guidanceList.append(item);
  }
  if (!guidanceList.childElementCount) {
    const item = document.createElement("li");
    item.textContent = "No clinician guidance yet.";
    guidanceList.append(item);
  }
}

export function showLearnerWorkspace(user: AccountUser, learner: AccountLearner): void {
  if (!supabaseClient) return;
  const owner = learner.accessRole === "owner";
  if (selection?.user.id !== user.id || selection.learner.id !== learner.id) {
    clearLearnerWorkspace();
    selection = { user, learner };
  }
  const current = selection!;
  activity.hidden = !owner;
  guidanceHeading.textContent = owner ? "Guidance from your care team" : "Guidance you’ve shared";
  guidanceForm.hidden = owner || !user.clinicianVerified;
  status.textContent = !owner && !user.clinicianVerified ? "Clinician verification is required to send guidance." : "";
  panel.hidden = false;
  void loadWorkspace(current);
}

function renderRound(feedback = ""): void {
  activityRounds.value = round;
  const target = symbols[rounds[round]];
  activityPrompt.textContent = `${feedback}Match the ${target.toLowerCase()}. ${round + 1} of ${rounds.length}.`;
  activityOptions.replaceChildren();
  for (const symbol of symbols) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "button button-secondary";
    button.dataset.shape = symbol.toLowerCase();
    const shape = document.createElement("span");
    shape.className = "activity-symbol";
    shape.setAttribute("aria-hidden", "true");
    shape.textContent = { Star: "★", Circle: "●", Triangle: "▲" }[symbol];
    button.append(shape, symbol);
    button.addEventListener("click", () => {
      if (symbol !== target) {
        activityPrompt.textContent = `Try another shape. Find the ${target.toLowerCase()}.`;
        return;
      }
      round += 1;
      if (round < rounds.length) {
        renderRound("You found it. ");
        activityOptions.querySelector("button")?.focus();
        return;
      }
      activityRounds.value = rounds.length;
      completionId = crypto.randomUUID();
      activityOptions.replaceChildren();
      activityPrompt.textContent = "You matched all the shapes. Nice work!";
      activitySave.hidden = false;
      activitySave.focus();
    });
    activityOptions.append(button);
  }
}

activityStart.addEventListener("click", () => {
  resetActivity();
  activityStart.hidden = true;
  activityStop.hidden = false;
  activityRounds.hidden = false;
  renderRound();
  activityOptions.querySelector("button")?.focus();
});

activityStop.addEventListener("click", () => {
  resetActivity();
  activityStart.focus();
});

activitySave.addEventListener("click", async () => {
  const current = selection;
  const id = completionId;
  if (!current || !id || !supabaseClient) return;
  activitySave.disabled = true;
  const { error } = await supabaseClient.from("activity_completions").insert({
    id, learner_id: current.learner.id, activity: "symbol-match",
  });
  if (selection !== current || completionId !== id) return;
  if (error && error.code !== "23505") {
    activitySave.disabled = false;
    activityPrompt.textContent = "Could not save your activity. Try again.";
    return;
  }
  resetActivity();
  activityPrompt.textContent = "Your activity was saved.";
  activityStart.focus();
  await loadWorkspace(current);
});

guidanceForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const current = selection;
  const guidance = guidanceInput.value.trim();
  const submit = guidanceForm.querySelector<HTMLButtonElement>("button")!;
  if (!current || !guidance || submit.disabled || !supabaseClient) return;
  submit.disabled = true;
  guidanceInput.disabled = true;
  const { error } = await supabaseClient.from("clinician_guidance").insert({
    learner_id: current.learner.id, clinician_user_id: current.user.id, guidance,
  });
  submit.disabled = false;
  guidanceInput.disabled = false;
  if (selection !== current) return;
  if (error) {
    status.textContent = "Guidance could not be sent. Check that this learner is still shared with you.";
    return;
  }
  guidanceForm.reset();
  status.textContent = "Guidance sent.";
  await loadWorkspace(current);
});
