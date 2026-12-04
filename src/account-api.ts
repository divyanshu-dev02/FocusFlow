import { isAuthSessionMissingError } from "@supabase/supabase-js";
import { isSupabaseConfigured, supabaseClient } from "./supabase";

export interface AccountUser {
  id: string;
  email: string;
  name: string;
  role: "caregiver" | "patient" | "clinician";
  clinicianVerified?: boolean;
}

export interface AccountLearner {
  id: string;
  learnerCode: string;
  shareCode: string;
  accessRole: "owner" | "clinician";
}

export interface SharedClinician {
  clinicianUserId: string;
  name: string;
  email: string;
}

export interface SavedSessionSummary {
  id: string;
  durationSeconds: number;
  steadyForwardSeconds: number;
  approximateBlinkCount: number | null;
  signalQuality: string;
  notes: string;
  createdAt: string;
}

export interface ProgressData {
  learnerId: string;
  learnerCode: string;
  totalSessions: number;
  averageDurationSeconds: number;
  averageSteadyForwardSeconds: number;
  averageBlinkCount: number | null;
  disclaimer: string;
  recentSessions: SavedSessionSummary[];
}

const PROGRESS_DISCLAIMER =
  "Descriptive session summary only. Camera cues are approximate proxies and do not measure attention, understanding, or clinical status.";

function generateShareCode(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0"))
    .join("")
    .toUpperCase();
}

function mapSupabaseUser(user: {
  id: string;
  email?: string;
  user_metadata?: Record<string, unknown>;
  app_metadata?: Record<string, unknown>;
}): AccountUser {
  const meta = user.user_metadata ?? {};
  const role = meta.role === "clinician" || meta.role === "patient" ? meta.role : "caregiver";
  const name = typeof meta.name === "string" && meta.name.trim() ? meta.name.trim() : (user.email ?? "Educator");
  return {
    id: user.id, email: user.email ?? "", name, role,
    clinicianVerified: user.app_metadata?.focusflow_clinician_verified === true,
  };
}

function formatSupabaseError(error: { code?: string; message: string }): string {
  if (["PGRST202", "PGRST205", "42P01", "42P17"].includes(error.code ?? "")) {
    return "The learner database needs setup. Run the current supabase/schema.sql in the Supabase SQL Editor.";
  }
  return error.message;
}

export function isAnyAuthConfigured(serverAuthConfigured: boolean): boolean {
  return isSupabaseConfigured() || serverAuthConfigured;
}

export async function getCurrentAccountUser(): Promise<AccountUser | null> {
  if (supabaseClient) {
    const { data, error } = await supabaseClient.auth.getUser();
    if (error && !isAuthSessionMissingError(error)) throw error;
    if (!data.user) return null;
    return mapSupabaseUser(data.user);
  }
  const res = await fetch("/api/auth/me", { headers: { Accept: "application/json" } });
  if (!res.ok) throw new Error("Account check failed.");
  const data: { user: AccountUser | null } = await res.json();
  return data.user;
}

export async function registerAccount(input: {
  name: string;
  role: AccountUser["role"];
  email: string;
  password: string;
}): Promise<{ ok: boolean; error?: string; message?: string }> {
  if (supabaseClient) {
    const { data, error } = await supabaseClient.auth.signUp({
      email: input.email.trim(),
      password: input.password,
      options: {
        data: { name: input.name.trim(), role: input.role },
        emailRedirectTo: window.location.origin,
      },
    });
    if (error) return { ok: false, error: error.message };
    if (!data.session) {
      return { ok: true, message: "Check your email to confirm your account, then sign in." };
    }
    return { ok: true };
  }
  if (input.role === "patient") return { ok: false, error: "Child accounts require the Supabase account service." };
  const res = await fetch("/api/auth/register", {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify(input),
  });
  const body: { error?: string } = await res.json();
  return res.ok ? { ok: true } : { ok: false, error: body.error ?? "Registration failed." };
}

export async function loginAccount(input: {
  email: string;
  password: string;
}): Promise<{ ok: boolean; error?: string }> {
  if (supabaseClient) {
    const { error } = await supabaseClient.auth.signInWithPassword({
      email: input.email.trim(),
      password: input.password,
    });
    return error ? { ok: false, error: error.message } : { ok: true };
  }
  const res = await fetch("/api/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify(input),
  });
  const body: { error?: string } = await res.json();
  return res.ok ? { ok: true } : { ok: false, error: body.error ?? "Sign in failed." };
}

export async function logoutAccount(): Promise<void> {
  if (supabaseClient) {
    const { error } = await supabaseClient.auth.signOut({ scope: "local" });
    if (error) throw error;
    return;
  }
  const response = await fetch("/api/auth/logout", { method: "POST" });
  if (!response.ok) throw new Error("Could not sign out.");
}

export async function fetchLearners(user: AccountUser): Promise<AccountLearner[]> {
  if (supabaseClient) {
    const { data, error } = await supabaseClient
      .from("learner_profiles")
      .select("id, owner_user_id, learner_code, share_code, created_at")
      .order("created_at", { ascending: false });
    if (error) throw new Error(formatSupabaseError(error));
    return (data ?? []).map((row) => ({
      id: row.id as string,
      learnerCode: row.learner_code as string,
      shareCode: row.share_code as string,
      accessRole: row.owner_user_id === user.id ? "owner" : "clinician",
    }));
  }
  const res = await fetch("/api/learners", { headers: { Accept: "application/json" } });
  if (!res.ok) return [];
  const data: { learners: AccountLearner[] } = await res.json();
  return data.learners;
}

export async function createLearnerProfile(
  user: AccountUser,
  learnerCode: string,
): Promise<{ ok: boolean; error?: string }> {
  if (supabaseClient) {
    const trimmed = learnerCode.trim();
    if (!/^[A-Za-z0-9_-]{2,32}$/.test(trimmed)) {
      return { ok: false, error: "Enter a short pseudonymized learner code (2-32 letters, numbers, - or _)." };
    }
    const { error } = await supabaseClient.from("learner_profiles").insert({
      owner_user_id: user.id,
      learner_code: trimmed,
      share_code: generateShareCode(),
    });
    return error ? { ok: false, error: formatSupabaseError(error) } : { ok: true };
  }
  const res = await fetch("/api/learners", {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ learnerCode }),
  });
  const body: { error?: string } = await res.json();
  return res.ok ? { ok: true } : { ok: false, error: body.error ?? "Could not add learner." };
}

export async function claimLearnerShareCode(shareCode: string): Promise<{ ok: boolean; error?: string }> {
  if (supabaseClient) {
    const { data, error } = await supabaseClient.rpc("claim_learner_by_share_code", {
      p_share_code: shareCode.trim(),
    });
    if (error) return { ok: false, error: formatSupabaseError(error) };
    if (!Array.isArray(data) || data.length === 0) {
      return { ok: false, error: "No learner matched that share code." };
    }
    return { ok: true };
  }
  const res = await fetch("/api/learners/claim", {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ shareCode }),
  });
  const body: { error?: string } = await res.json();
  return res.ok ? { ok: true } : { ok: false, error: body.error ?? "Could not link learner." };
}

export async function fetchLearnerProgress(
  user: AccountUser,
  learnerId: string,
): Promise<{ learner: AccountLearner; progress: ProgressData; sharedClinicians: SharedClinician[] | null }> {
  if (supabaseClient) {
    const { data: lRow, error: lErr } = await supabaseClient
      .from("learner_profiles")
      .select("id, owner_user_id, learner_code, share_code")
      .eq("id", learnerId)
      .single();
    if (lErr || !lRow) throw new Error(lErr ? formatSupabaseError(lErr) : "Learner not found.");

    const isOwner = lRow.owner_user_id === user.id;
    const learner: AccountLearner = {
      id: lRow.id as string,
      learnerCode: lRow.learner_code as string,
      shareCode: lRow.share_code as string,
      accessRole: isOwner ? "owner" : "clinician",
    };

    const { data: sRows, error: sErr } = await supabaseClient
      .from("session_summaries")
      .select("id, duration_seconds, steady_forward_seconds, approximate_blink_count, signal_quality, notes, created_at")
      .eq("learner_id", learnerId)
      .order("created_at", { ascending: false })
      .limit(20);
    if (sErr) throw new Error(formatSupabaseError(sErr));

    const recentSessions: SavedSessionSummary[] = (sRows ?? []).map((r) => ({
      id: r.id as string,
      durationSeconds: r.duration_seconds as number,
      steadyForwardSeconds: r.steady_forward_seconds as number,
      approximateBlinkCount: r.approximate_blink_count as number | null,
      signalQuality: r.signal_quality as string,
      notes: (r.notes as string) ?? "",
      createdAt: r.created_at as string,
    }));

    const totalSessions = recentSessions.length;
    const totalDuration = recentSessions.reduce((sum, s) => sum + s.durationSeconds, 0);
    const totalSteady = recentSessions.reduce((sum, s) => sum + s.steadyForwardSeconds, 0);
    const blinkSessions = recentSessions.filter((s) => s.approximateBlinkCount !== null);
    const averageBlinkCount =
      blinkSessions.length > 0
        ? Math.round(blinkSessions.reduce((sum, s) => sum + (s.approximateBlinkCount ?? 0), 0) / blinkSessions.length)
        : null;

    let sharedClinicians: SharedClinician[] | null = null;
    if (isOwner) {
      const { data: cRows, error: cErr } = await supabaseClient
        .from("clinician_access")
        .select("clinician_user_id, clinician_name, clinician_email")
        .eq("learner_id", learnerId);
      if (cErr) throw new Error(formatSupabaseError(cErr));
      sharedClinicians = (cRows ?? []).map((c) => ({
        clinicianUserId: c.clinician_user_id as string,
        name: (c.clinician_name as string) || "Clinician",
        email: (c.clinician_email as string) || "",
      }));
    }

    return {
      learner,
      progress: {
        learnerId: learner.id,
        learnerCode: learner.learnerCode,
        totalSessions,
        averageDurationSeconds: totalSessions > 0 ? Math.round(totalDuration / totalSessions) : 0,
        averageSteadyForwardSeconds: totalSessions > 0 ? Math.round(totalSteady / totalSessions) : 0,
        averageBlinkCount,
        disclaimer: PROGRESS_DISCLAIMER,
        recentSessions,
      },
      sharedClinicians,
    };
  }

  const res = await fetch(`/api/learners/${encodeURIComponent(learnerId)}/progress`, {
    headers: { Accept: "application/json" },
  });
  if (!res.ok) throw new Error("Could not load learner progress.");
  return await res.json();
}

export async function saveLearnerSessionSummary(
  user: AccountUser,
  learnerId: string,
  payload: {
    durationSeconds: number;
    steadyForwardSeconds: number;
    approximateBlinkCount: number | null;
    signalQuality: string;
    notes: string;
  },
): Promise<{ ok: boolean; error?: string }> {
  if (supabaseClient) {
    const { error } = await supabaseClient.from("session_summaries").insert({
      learner_id: learnerId,
      recorded_by_user_id: user.id,
      duration_seconds: payload.durationSeconds,
      steady_forward_seconds: payload.steadyForwardSeconds,
      approximate_blink_count: payload.approximateBlinkCount,
      signal_quality: payload.signalQuality,
      notes: payload.notes.trim(),
    });
    return error ? { ok: false, error: formatSupabaseError(error) } : { ok: true };
  }
  const res = await fetch(`/api/learners/${encodeURIComponent(learnerId)}/sessions`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify(payload),
  });
  const body: { error?: string } = await res.json();
  return res.ok ? { ok: true } : { ok: false, error: body.error ?? "Could not save session summary." };
}

export async function deleteLearnerSessionSummary(sessionId: string): Promise<boolean> {
  if (supabaseClient) {
    const { error } = await supabaseClient.from("session_summaries").delete().eq("id", sessionId);
    return !error;
  }
  const res = await fetch(`/api/sessions/${encodeURIComponent(sessionId)}`, { method: "DELETE" });
  return res.ok;
}

export async function revokeLearnerClinician(learnerId: string, clinicianUserId: string): Promise<boolean> {
  if (supabaseClient) {
    const { data, error } = await supabaseClient.rpc("revoke_learner_clinician", {
      p_learner_id: learnerId,
      p_clinician_user_id: clinicianUserId,
    });
    return !error && data === true;
  }
  const res = await fetch(`/api/learners/${encodeURIComponent(learnerId)}/clinicians/${encodeURIComponent(clinicianUserId)}`, {
    method: "DELETE",
  });
  return res.ok;
}

export async function deleteLearnerProfile(learnerId: string): Promise<boolean> {
  if (supabaseClient) {
    const { error } = await supabaseClient.from("learner_profiles").delete().eq("id", learnerId);
    return !error;
  }
  const res = await fetch(`/api/learners/${encodeURIComponent(learnerId)}`, { method: "DELETE" });
  return res.ok;
}

export async function exportLearnerJson(user: AccountUser, learnerId: string): Promise<string | null> {
  if (supabaseClient) {
    const data = await fetchLearnerProgress(user, learnerId);
    return JSON.stringify(
      {
        exportedAt: new Date().toISOString(),
        learner: { id: data.learner.id, learnerCode: data.learner.learnerCode },
        progress: data.progress,
        sessions: data.progress.recentSessions,
      },
      null,
      2,
    );
  }
  const res = await fetch(`/api/learners/${encodeURIComponent(learnerId)}/export`);
  return res.ok ? await res.text() : null;
}
