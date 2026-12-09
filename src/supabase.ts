import { createClient } from "@supabase/supabase-js";
import type { AccessRole, LearnerRecord, SessionRecord, TaskAssignment, WorkspaceUser } from "./workspace-data";
import { ROLE_CAPABILITIES } from "./workspace-permissions";

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL?.trim();
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY?.trim();

export const supabaseConfigured = Boolean(supabaseUrl && supabaseAnonKey);
export const demoModeAllowed = import.meta.env.DEV || !supabaseConfigured;
export const supabase = supabaseConfigured
  ? createClient(supabaseUrl!, supabaseAnonKey!, {
      auth: { autoRefreshToken: true, persistSession: true, detectSessionInUrl: true },
    })
  : null;

const DEMO_PROFILE_KEY = "focusflow.demo.profile.v1";
const DEMO_DATA_KEY = "focusflow.demo.workspace.v1";

interface DemoStore {
  learners: LearnerRecord[];
  tasks: TaskAssignment[];
  sessions: SessionRecord[];
}

const emptyDemoStore = (): DemoStore => ({ learners: [], tasks: [], sessions: [] });

function readDemoStore(): DemoStore {
  try {
    const stored = window.localStorage.getItem(DEMO_DATA_KEY);
    if (!stored) return emptyDemoStore();
    const parsed: unknown = JSON.parse(stored);
    if (
      typeof parsed !== "object" ||
      parsed === null ||
      !("learners" in parsed) ||
      !Array.isArray(parsed.learners) ||
      !("tasks" in parsed) ||
      !Array.isArray(parsed.tasks) ||
      !("sessions" in parsed) ||
      !Array.isArray(parsed.sessions)
    ) {
      throw new Error("The local demo data is invalid. Clear this browser's FocusFlow demo data to continue.");
    }
    return parsed as DemoStore;
  } catch (error) {
    if (error instanceof SyntaxError) {
      throw new Error("The local demo data could not be read. Clear this browser's FocusFlow demo data to continue.");
    }
    throw error;
  }
}

function writeDemoStore(store: DemoStore): void {
  try {
    window.localStorage.setItem(DEMO_DATA_KEY, JSON.stringify(store));
  } catch {
    throw new Error("This browser could not save the demo data. Check available local storage and try again.");
  }
}

function ensureDemoRoleWorkspace(role: AccessRole): void {
  const store = readDemoStore();
  let migratedLegacyLearners = false;
  for (const learner of store.learners) {
    if (!isAccessRole(learner.accessRole)) {
      learner.accessRole = role;
      learner.isOwner = role === "guardian" || role === "educator";
      migratedLegacyLearners = true;
    }
  }
  if (store.learners.some((learner) => isAccessRole(learner.accessRole) && learner.accessRole === role)) {
    if (migratedLegacyLearners) writeDemoStore(store);
    return;
  }

  const learnerId = crypto.randomUUID();
  const createdAt = new Date().toISOString();
  store.learners.push({
    id: learnerId,
    displayName: "Demo learner",
    createdAt,
    accessRole: role,
    isOwner: role === "guardian" || role === "educator",
  });
  store.tasks.push({
    id: crypto.randomUUID(),
    learnerId,
    title: "Choose a story together",
    instructions: "Offer two choices and let the learner decide. A break is always okay.",
    createdAt,
    status: "assigned",
    completedAt: null,
    celebrationStars: 0,
  });
  writeDemoStore(store);
}

function demoLearnerForRole(
  store: DemoStore,
  user: WorkspaceUser,
  learnerId: string,
): LearnerRecord | undefined {
  const learner = store.learners.find((item) => item.id === learnerId);
  if (!learner) return undefined;
  return !isAccessRole(learner.accessRole) || learner.accessRole === user.role ? learner : undefined;
}

function getDemoUser(): WorkspaceUser | null {
  try {
    const value = window.localStorage.getItem(DEMO_PROFILE_KEY);
    if (!value) return null;
    const parsed: unknown = JSON.parse(value);
    if (
      typeof parsed !== "object" ||
      parsed === null ||
      !("displayName" in parsed) ||
      typeof parsed.displayName !== "string" ||
      !("role" in parsed) ||
      !isAccessRole(parsed.role)
    ) {
      throw new Error("The local demo profile is invalid. Re-enter demo access to continue.");
    }
    return {
      id: "local-demo",
      email: "",
      displayName: parsed.displayName,
      role: parsed.role,
      mode: "demo",
    };
  } catch (error) {
    if (error instanceof SyntaxError) {
      throw new Error("The local demo profile could not be read. Re-enter demo access to continue.");
    }
    throw error;
  }
}

function isAccessRole(value: unknown): value is AccessRole {
  return value === "guardian" || value === "educator" || value === "therapist" || value === "caregiver";
}

async function loadCloudUser(userId: string, email: string): Promise<WorkspaceUser> {
  if (!supabase) throw new Error("Online sign-in is not configured.");
  const { data, error } = await supabase
    .from("profiles")
    .select("display_name, role")
    .eq("id", userId)
    .maybeSingle();
  if (error) throw new Error(`Couldn't load your account profile: ${error.message}`);
  if (!data || !isAccessRole(data.role)) {
    throw new Error("Your account profile is missing. Contact the workspace administrator.");
  }
  return { id: userId, email, displayName: data.display_name, role: data.role, mode: "cloud" };
}

export async function getCurrentWorkspaceUser(): Promise<WorkspaceUser | null> {
  if (supabase) {
    const { data, error } = await supabase.auth.getSession();
    if (error) throw new Error(`Couldn't restore your sign-in: ${error.message}`);
    if (data.session?.user) {
      return loadCloudUser(data.session.user.id, data.session.user.email ?? "");
    }
  }
  if (!demoModeAllowed) return null;
  const demoUser = getDemoUser();
  if (demoUser) ensureDemoRoleWorkspace(demoUser.role);
  return demoUser;
}

export async function signIn(email: string, password: string): Promise<WorkspaceUser> {
  if (!supabase) throw new Error("Online sign-in isn't configured for this deployment.");
  const { data, error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) throw new Error(error.message);
  if (!data.user) throw new Error("Sign-in completed without an account. Please try again.");
  return loadCloudUser(data.user.id, data.user.email ?? email);
}

export async function signUp(
  email: string,
  password: string,
  displayName: string,
  role: AccessRole,
): Promise<{ user: WorkspaceUser | null; confirmationRequired: boolean }> {
  if (!supabase) throw new Error("Online sign-up isn't configured for this deployment.");
  const { data, error } = await supabase.auth.signUp({
    email,
    password,
    options: { data: { display_name: displayName, role } },
  });
  if (error) throw new Error(error.message);
  if (!data.user) throw new Error("Sign-up didn't return an account. Please try again.");
  if (!data.session) return { user: null, confirmationRequired: true };
  return {
    user: await loadCloudUser(data.user.id, data.user.email ?? email),
    confirmationRequired: false,
  };
}

export async function enterDemo(displayName: string, role: AccessRole): Promise<WorkspaceUser> {
  if (!demoModeAllowed) throw new Error("Local demo access is available only in development builds.");
  try {
    window.localStorage.setItem(DEMO_PROFILE_KEY, JSON.stringify({ displayName, role }));
  } catch {
    throw new Error("This browser couldn't save your demo profile. Check local storage and try again.");
  }
  ensureDemoRoleWorkspace(role);
  return { id: "local-demo", email: "", displayName, role, mode: "demo" };
}

export async function signOut(user: WorkspaceUser): Promise<void> {
  if (user.mode === "demo") {
    window.localStorage.removeItem(DEMO_PROFILE_KEY);
    return;
  }
  if (!supabase) throw new Error("Online sign-in is not configured.");
  const { error } = await supabase.auth.signOut();
  if (error) throw new Error(`Couldn't sign out: ${error.message}`);
}

export async function listLearners(user: WorkspaceUser): Promise<LearnerRecord[]> {
  if (user.mode === "demo") {
    return readDemoStore().learners
      .filter((learner) => !isAccessRole(learner.accessRole) || learner.accessRole === user.role)
      .map((learner) => ({
        ...learner,
        accessRole: isAccessRole(learner.accessRole) ? learner.accessRole : user.role,
      }));
  }
  if (!supabase) throw new Error("Online storage is not configured.");
  const { data, error } = await supabase
    .from("learners")
    .select("id, display_name, created_at, learner_access!inner(access_role, is_owner)")
    .order("created_at", { ascending: true });
  if (error) throw new Error(`Couldn't load learner profiles: ${error.message}`);
  return data.map((row) => {
    const membership = row.learner_access[0];
    if (!membership || !isAccessRole(membership.access_role)) {
      throw new Error("A learner access role is missing. Contact the workspace owner.");
    }
    return {
      id: row.id,
      displayName: row.display_name,
      createdAt: row.created_at,
      accessRole: membership.access_role,
      isOwner: membership.is_owner,
    };
  });
}

export async function createLearner(user: WorkspaceUser, displayName: string): Promise<LearnerRecord> {
  if (user.mode === "demo") {
    if (!ROLE_CAPABILITIES[user.role].manageLearners) {
      throw new Error("This demo role cannot create learner profiles.");
    }
    const learner: LearnerRecord = {
      id: crypto.randomUUID(),
      displayName,
      createdAt: new Date().toISOString(),
      accessRole: user.role,
      isOwner: true,
    };
    const store = readDemoStore();
    store.learners.push(learner);
    writeDemoStore(store);
    return learner;
  }
  if (!supabase) throw new Error("Online storage is not configured.");
  const { data, error } = await supabase
    .from("learners")
    .insert({ display_name: displayName })
    .select("id, display_name, created_at")
    .single();
  if (error) throw new Error(`Couldn't create the learner profile: ${error.message}`);
  return {
    id: data.id,
    displayName: data.display_name,
    createdAt: data.created_at,
    accessRole: user.role,
    isOwner: true,
  };
}

export async function deleteLearner(user: WorkspaceUser, learnerId: string): Promise<void> {
  if (user.mode === "demo") {
    const store = readDemoStore();
    const learner = demoLearnerForRole(store, user, learnerId);
    if (
      !learner?.isOwner ||
      !ROLE_CAPABILITIES[user.role].manageLearners
    ) {
      throw new Error("Only a guardian or educator profile owner can delete this learner.");
    }
    store.learners = store.learners.filter((learner) => learner.id !== learnerId);
    store.tasks = store.tasks.filter((task) => task.learnerId !== learnerId);
    store.sessions = store.sessions.filter((session) => session.learnerId !== learnerId);
    writeDemoStore(store);
    return;
  }
  if (!supabase) throw new Error("Online storage is not configured.");
  const { data, error } = await supabase.from("learners").delete().eq("id", learnerId).select("id");
  if (error) throw new Error(`Couldn't delete this learner and their records: ${error.message}`);
  if (data.length === 0) throw new Error("Only the profile owner can delete this learner.");
}

export async function inviteCollaborator(
  user: WorkspaceUser,
  learnerId: string,
  email: string,
  role: AccessRole,
): Promise<void> {
  if (user.mode === "demo") {
    throw new Error("Inviting another account requires configured online sign-in and storage.");
  }
  if (!supabase) throw new Error("Online storage is not configured.");
  const { error } = await supabase.rpc("invite_learner_collaborator", {
    p_learner_id: learnerId,
    p_email: email,
    p_role: role,
  });
  if (error) throw new Error(`Couldn't share this learner: ${error.message}`);
}

export async function listTasks(user: WorkspaceUser, learnerId: string): Promise<TaskAssignment[]> {
  if (user.mode === "demo") {
    const store = readDemoStore();
    if (!demoLearnerForRole(store, user, learnerId)) return [];
    return store.tasks.filter((task) => task.learnerId === learnerId);
  }
  if (!supabase) throw new Error("Online storage is not configured.");
  const { data, error } = await supabase
    .from("task_assignments")
    .select("id, learner_id, title, instructions, created_at, status, completed_at, celebration_stars")
    .eq("learner_id", learnerId)
    .order("created_at", { ascending: false });
  if (error) throw new Error(`Couldn't load learning tasks: ${error.message}`);
  return data.map((row) => ({
    id: row.id,
    learnerId: row.learner_id,
    title: row.title,
    instructions: row.instructions,
    createdAt: row.created_at,
    status: row.status,
    completedAt: row.completed_at,
    celebrationStars: row.celebration_stars,
  }));
}

export async function createTask(
  user: WorkspaceUser,
  learnerId: string,
  title: string,
  instructions: string,
): Promise<TaskAssignment> {
  if (user.mode === "demo") {
    const store = readDemoStore();
    if (!ROLE_CAPABILITIES[user.role].assignTasks) {
      throw new Error("Caregiver demo profiles can complete assigned activities but cannot create them.");
    }
    if (!demoLearnerForRole(store, user, learnerId)) {
      throw new Error("This learner isn't available to this demo role.");
    }
    const task: TaskAssignment = {
      id: crypto.randomUUID(),
      learnerId,
      title,
      instructions,
      createdAt: new Date().toISOString(),
      status: "assigned",
      completedAt: null,
      celebrationStars: 0,
    };
    store.tasks.push(task);
    writeDemoStore(store);
    return task;
  }
  if (!supabase) throw new Error("Online storage is not configured.");
  const { data, error } = await supabase
    .from("task_assignments")
    .insert({ learner_id: learnerId, title, instructions })
    .select("id, learner_id, title, instructions, created_at, status, completed_at, celebration_stars")
    .single();
  if (error) throw new Error(`Couldn't assign this task: ${error.message}`);
  return {
    id: data.id,
    learnerId: data.learner_id,
    title: data.title,
    instructions: data.instructions,
    createdAt: data.created_at,
    status: data.status,
    completedAt: data.completed_at,
    celebrationStars: data.celebration_stars,
  };
}

export async function completeTask(user: WorkspaceUser, taskId: string): Promise<void> {
  if (user.mode === "demo") {
    const store = readDemoStore();
    const task = store.tasks.find((item) => item.id === taskId);
    if (!task || !demoLearnerForRole(store, user, task.learnerId)) {
      throw new Error("This task is no longer available.");
    }
    if (task.status !== "assigned") {
      throw new Error("This task was already completed or is no longer available.");
    }
    task.status = "completed";
    task.completedAt = new Date().toISOString();
    task.celebrationStars = 1;
    writeDemoStore(store);
    return;
  }
  if (!supabase) throw new Error("Online storage is not configured.");
  const { error } = await supabase.rpc("complete_learner_task", {
    target_task_id: taskId,
  });
  if (error) throw new Error(`Couldn't update task progress: ${error.message}`);
}

export async function listSessions(user: WorkspaceUser, learnerId: string): Promise<SessionRecord[]> {
  if (user.mode === "demo") {
    const store = readDemoStore();
    if (!demoLearnerForRole(store, user, learnerId)) return [];
    return store.sessions
      .filter((session) => session.learnerId === learnerId)
      .sort((left, right) => right.startedAt.localeCompare(left.startedAt));
  }
  if (!supabase) throw new Error("Online storage is not configured.");
  const { data, error } = await supabase
    .from("session_records")
    .select("id, learner_id, task_id, started_at, ended_at, duration_seconds, camera_used, blink_count, forward_facing_seconds, tracking_quality")
    .eq("learner_id", learnerId)
    .order("started_at", { ascending: false });
  if (error) throw new Error(`Couldn't load session records: ${error.message}`);
  return data.map((row) => ({
    id: row.id,
    learnerId: row.learner_id,
    taskId: row.task_id,
    startedAt: row.started_at,
    endedAt: row.ended_at,
    durationSeconds: row.duration_seconds,
    cameraUsed: row.camera_used,
    blinkCount: row.blink_count,
    forwardFacingSeconds: row.forward_facing_seconds,
    trackingQuality: row.tracking_quality,
  }));
}

export async function saveSession(user: WorkspaceUser, session: SessionRecord): Promise<void> {
  if (user.mode === "demo") {
    const store = readDemoStore();
    if (!demoLearnerForRole(store, user, session.learnerId)) {
      throw new Error("This learner isn't available to this demo role.");
    }
    if (session.cameraUsed && !ROLE_CAPABILITIES[user.role].cameraObservations) {
      throw new Error("Camera observations are not available for this demo role.");
    }
    store.sessions.push(session);
    writeDemoStore(store);
    return;
  }
  if (!supabase) throw new Error("Online storage is not configured.");
  const { error } = await supabase.from("session_records").insert({
    id: session.id,
    learner_id: session.learnerId,
    task_id: session.taskId,
    started_at: session.startedAt,
    ended_at: session.endedAt,
    duration_seconds: session.durationSeconds,
    camera_used: session.cameraUsed,
    blink_count: session.blinkCount,
    forward_facing_seconds: session.forwardFacingSeconds,
    tracking_quality: session.trackingQuality,
  });
  if (!error) return;
  if (error.code === "23505") {
    const { data, error: verifyError } = await supabase
      .from("session_records")
      .select("id")
      .eq("id", session.id)
      .eq("learner_id", session.learnerId)
      .maybeSingle();
    if (!verifyError && data) return;
  }
  throw new Error(`Couldn't save this session: ${error.message}`);
}
