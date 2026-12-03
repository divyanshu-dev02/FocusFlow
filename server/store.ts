import { randomBytes, randomUUID } from "node:crypto";
import { Pool } from "pg";
import { hashPassword, normalizeEmail, verifyPassword, type UserRole } from "./auth.js";
import { containsObviousIdentifier } from "./agent.js";

export type SignalQualityLabel = "idle" | "warming" | "limited" | "steady";

export interface UserPublic {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  createdAt: string;
}

export interface LearnerProfile {
  id: string;
  ownerUserId: string;
  learnerCode: string;
  shareCode: string;
  createdAt: string;
  accessRole: "owner" | "clinician";
}

export interface SharedClinician {
  clinicianUserId: string;
  name: string;
  email: string;
  grantedAt: string;
}

export interface SessionSummary {
  id: string;
  learnerId: string;
  recordedByUserId: string;
  durationSeconds: number;
  steadyForwardSeconds: number;
  approximateBlinkCount: number | null;
  signalQuality: SignalQualityLabel;
  notes: string;
  createdAt: string;
}

export interface ProgressSummary {
  learnerId: string;
  learnerCode: string;
  totalSessions: number;
  totalDurationSeconds: number;
  averageDurationSeconds: number;
  averageSteadyForwardSeconds: number;
  averageBlinkCount: number | null;
  disclaimer: string;
  recentSessions: SessionSummary[];
}

export interface CreateSessionInput {
  durationSeconds: number;
  steadyForwardSeconds: number;
  approximateBlinkCount: number | null;
  signalQuality: SignalQualityLabel;
  notes: string;
}

export const PROGRESS_DISCLAIMER =
  "Descriptive session summary only. Camera cues are approximate proxies and do not measure attention, understanding, or clinical status.";

export function validateLearnerCode(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (trimmed.length < 2 || trimmed.length > 32) return null;
  if (!/^[A-Za-z0-9_-]+$/.test(trimmed)) return null;
  return trimmed;
}

export function validateSessionInput(body: unknown): CreateSessionInput | null {
  if (typeof body !== "object" || body === null) return null;
  const c = body as Record<string, unknown>;
  const durationSeconds = Number(c.durationSeconds);
  const steadyForwardSeconds = Number(c.steadyForwardSeconds);
  const blinkRaw = c.approximateBlinkCount;
  const approximateBlinkCount =
    blinkRaw === null || blinkRaw === undefined ? null : Number(blinkRaw);

  if (
    !Number.isInteger(durationSeconds) ||
    durationSeconds < 0 ||
    durationSeconds > 28_800
  ) {
    return null;
  }
  if (
    !Number.isInteger(steadyForwardSeconds) ||
    steadyForwardSeconds < 0 ||
    steadyForwardSeconds > durationSeconds + 60
  ) {
    return null;
  }
  if (
    approximateBlinkCount !== null &&
    (!Number.isInteger(approximateBlinkCount) || approximateBlinkCount < 0 || approximateBlinkCount > 20_000)
  ) {
    return null;
  }
  const quality = c.signalQuality;
  if (quality !== "idle" && quality !== "warming" && quality !== "limited" && quality !== "steady") {
    return null;
  }
  const notes = typeof c.notes === "string" ? c.notes.trim() : "";
  if (notes.length > 4_000 || containsObviousIdentifier(notes)) {
    return null;
  }
  return {
    durationSeconds,
    steadyForwardSeconds,
    approximateBlinkCount,
    signalQuality: quality,
    notes,
  };
}

export function computeProgressSummary(
  learner: Pick<LearnerProfile, "id" | "learnerCode">,
  sessions: SessionSummary[],
): ProgressSummary {
  const sorted = [...sessions].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const totalSessions = sorted.length;
  const totalDurationSeconds = sorted.reduce((sum, s) => sum + s.durationSeconds, 0);
  const totalSteady = sorted.reduce((sum, s) => sum + s.steadyForwardSeconds, 0);
  const blinkSessions = sorted.filter((s) => s.approximateBlinkCount !== null);
  const averageBlinkCount =
    blinkSessions.length > 0
      ? Math.round(
          blinkSessions.reduce((sum, s) => sum + (s.approximateBlinkCount ?? 0), 0) /
            blinkSessions.length,
        )
      : null;

  return {
    learnerId: learner.id,
    learnerCode: learner.learnerCode,
    totalSessions,
    totalDurationSeconds,
    averageDurationSeconds: totalSessions > 0 ? Math.round(totalDurationSeconds / totalSessions) : 0,
    averageSteadyForwardSeconds: totalSessions > 0 ? Math.round(totalSteady / totalSessions) : 0,
    averageBlinkCount,
    disclaimer: PROGRESS_DISCLAIMER,
    recentSessions: sorted.slice(0, 20),
  };
}

function generateShareCode(): string {
  return randomBytes(4).toString("hex").toUpperCase();
}

export interface FocusFlowStore {
  createUser(input: { email: string; name: string; password: string; role: UserRole }): Promise<UserPublic>;
  verifyUserCredentials(email: string, password: string): Promise<UserPublic | null>;
  createAuthSession(userId: string, tokenHash: string, expiresAt: Date): Promise<void>;
  getUserBySessionTokenHash(tokenHash: string): Promise<UserPublic | null>;
  deleteAuthSession(tokenHash: string): Promise<void>;

  createLearner(ownerUserId: string, learnerCode: string): Promise<LearnerProfile>;
  listLearnersForUser(user: UserPublic): Promise<LearnerProfile[]>;
  getLearnerForUser(learnerId: string, user: UserPublic): Promise<LearnerProfile | null>;
  deleteLearner(learnerId: string, ownerUserId: string): Promise<boolean>;

  claimLearnerByShareCode(clinicianUserId: string, shareCode: string): Promise<LearnerProfile | null>;
  listSharedClinicians(learnerId: string, ownerUserId: string): Promise<SharedClinician[] | null>;
  revokeClinicianAccess(learnerId: string, ownerUserId: string, clinicianUserId: string): Promise<boolean>;

  createSessionSummary(
    learnerId: string,
    recordedByUserId: string,
    input: CreateSessionInput,
  ): Promise<SessionSummary>;
  listSessionSummaries(learnerId: string): Promise<SessionSummary[]>;
  deleteSessionSummary(sessionId: string, ownerUserId: string): Promise<boolean>;
}

interface MemoryUser extends UserPublic {
  passwordHash: string;
}

export class MemoryFocusFlowStore implements FocusFlowStore {
  private readonly users = new Map<string, MemoryUser>();
  private readonly usersByEmail = new Map<string, string>();
  private readonly authSessions = new Map<string, { userId: string; expiresAt: number }>();
  private readonly learners = new Map<string, Omit<LearnerProfile, "accessRole">>();
  private readonly clinicianAccess = new Map<string, Map<string, string>>();
  private readonly summaries = new Map<string, SessionSummary>();

  async createUser(input: { email: string; name: string; password: string; role: UserRole }): Promise<UserPublic> {
    const email = normalizeEmail(input.email);
    if (this.usersByEmail.has(email)) {
      throw new Error("DUPLICATE_EMAIL");
    }
    const id = randomUUID();
    const record: MemoryUser = {
      id,
      email,
      name: input.name.trim(),
      role: input.role,
      passwordHash: hashPassword(input.password),
      createdAt: new Date().toISOString(),
    };
    this.users.set(id, record);
    this.usersByEmail.set(email, id);
    return { id: record.id, email: record.email, name: record.name, role: record.role, createdAt: record.createdAt };
  }

  async verifyUserCredentials(email: string, password: string): Promise<UserPublic | null> {
    const userId = this.usersByEmail.get(normalizeEmail(email));
    if (!userId) return null;
    const user = this.users.get(userId);
    if (!user || !verifyPassword(password, user.passwordHash)) return null;
    return { id: user.id, email: user.email, name: user.name, role: user.role, createdAt: user.createdAt };
  }

  async createAuthSession(userId: string, tokenHash: string, expiresAt: Date): Promise<void> {
    this.authSessions.set(tokenHash, { userId, expiresAt: expiresAt.getTime() });
  }

  async getUserBySessionTokenHash(tokenHash: string): Promise<UserPublic | null> {
    const session = this.authSessions.get(tokenHash);
    if (!session) return null;
    if (session.expiresAt <= Date.now()) {
      this.authSessions.delete(tokenHash);
      return null;
    }
    const user = this.users.get(session.userId);
    if (!user) return null;
    return { id: user.id, email: user.email, name: user.name, role: user.role, createdAt: user.createdAt };
  }

  async deleteAuthSession(tokenHash: string): Promise<void> {
    this.authSessions.delete(tokenHash);
  }

  async createLearner(ownerUserId: string, learnerCode: string): Promise<LearnerProfile> {
    const id = randomUUID();
    const base = {
      id,
      ownerUserId,
      learnerCode,
      shareCode: generateShareCode(),
      createdAt: new Date().toISOString(),
    };
    this.learners.set(id, base);
    return { ...base, accessRole: "owner" };
  }

  async listLearnersForUser(user: UserPublic): Promise<LearnerProfile[]> {
    const result: LearnerProfile[] = [];
    for (const learner of this.learners.values()) {
      if (learner.ownerUserId === user.id) {
        result.push({ ...learner, accessRole: "owner" });
      } else if (user.role === "clinician" && this.clinicianAccess.get(learner.id)?.has(user.id)) {
        result.push({ ...learner, accessRole: "clinician" });
      }
    }
    return result.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async getLearnerForUser(learnerId: string, user: UserPublic): Promise<LearnerProfile | null> {
    const learner = this.learners.get(learnerId);
    if (!learner) return null;
    if (learner.ownerUserId === user.id) return { ...learner, accessRole: "owner" };
    if (user.role === "clinician" && this.clinicianAccess.get(learner.id)?.has(user.id)) {
      return { ...learner, accessRole: "clinician" };
    }
    return null;
  }

  async deleteLearner(learnerId: string, ownerUserId: string): Promise<boolean> {
    const learner = this.learners.get(learnerId);
    if (!learner || learner.ownerUserId !== ownerUserId) return false;
    this.learners.delete(learnerId);
    this.clinicianAccess.delete(learnerId);
    for (const [id, summary] of this.summaries) {
      if (summary.learnerId === learnerId) this.summaries.delete(id);
    }
    return true;
  }

  async claimLearnerByShareCode(clinicianUserId: string, shareCode: string): Promise<LearnerProfile | null> {
    const normalized = shareCode.trim().toUpperCase();
    for (const learner of this.learners.values()) {
      if (learner.shareCode === normalized) {
        if (learner.ownerUserId === clinicianUserId) return { ...learner, accessRole: "owner" };
        let map = this.clinicianAccess.get(learner.id);
        if (!map) {
          map = new Map();
          this.clinicianAccess.set(learner.id, map);
        }
        if (!map.has(clinicianUserId)) map.set(clinicianUserId, new Date().toISOString());
        return { ...learner, accessRole: "clinician" };
      }
    }
    return null;
  }

  async listSharedClinicians(learnerId: string, ownerUserId: string): Promise<SharedClinician[] | null> {
    const learner = this.learners.get(learnerId);
    if (!learner || learner.ownerUserId !== ownerUserId) return null;
    const map = this.clinicianAccess.get(learnerId);
    if (!map) return [];
    const list: SharedClinician[] = [];
    for (const [clinicianUserId, grantedAt] of map) {
      const user = this.users.get(clinicianUserId);
      if (user) {
        list.push({ clinicianUserId, name: user.name, email: user.email, grantedAt });
      }
    }
    return list;
  }

  async revokeClinicianAccess(learnerId: string, ownerUserId: string, clinicianUserId: string): Promise<boolean> {
    const learner = this.learners.get(learnerId);
    if (!learner || learner.ownerUserId !== ownerUserId) return false;
    return this.clinicianAccess.get(learnerId)?.delete(clinicianUserId) ?? false;
  }

  async createSessionSummary(
    learnerId: string,
    recordedByUserId: string,
    input: CreateSessionInput,
  ): Promise<SessionSummary> {
    const id = randomUUID();
    const record: SessionSummary = {
      id,
      learnerId,
      recordedByUserId,
      durationSeconds: input.durationSeconds,
      steadyForwardSeconds: input.steadyForwardSeconds,
      approximateBlinkCount: input.approximateBlinkCount,
      signalQuality: input.signalQuality,
      notes: input.notes,
      createdAt: new Date().toISOString(),
    };
    this.summaries.set(id, record);
    return record;
  }

  async listSessionSummaries(learnerId: string): Promise<SessionSummary[]> {
    return Array.from(this.summaries.values())
      .filter((s) => s.learnerId === learnerId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async deleteSessionSummary(sessionId: string, ownerUserId: string): Promise<boolean> {
    const summary = this.summaries.get(sessionId);
    if (!summary) return false;
    const learner = this.learners.get(summary.learnerId);
    if (!learner || learner.ownerUserId !== ownerUserId) return false;
    return this.summaries.delete(sessionId);
  }
}

const pools = new Map<string, { pool: Pool; initPromise: Promise<void> | null }>();

async function ensureSchema(pool: Pool): Promise<void> {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('caregiver', 'clinician')),
      password_hash TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS auth_sessions (
      token_hash TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at TIMESTAMPTZ NOT NULL
    );
    CREATE TABLE IF NOT EXISTS learner_profiles (
      id TEXT PRIMARY KEY,
      owner_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      learner_code TEXT NOT NULL,
      share_code TEXT UNIQUE NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS clinician_access (
      learner_id TEXT NOT NULL REFERENCES learner_profiles(id) ON DELETE CASCADE,
      clinician_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      granted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (learner_id, clinician_user_id)
    );
    CREATE TABLE IF NOT EXISTS session_summaries (
      id TEXT PRIMARY KEY,
      learner_id TEXT NOT NULL REFERENCES learner_profiles(id) ON DELETE CASCADE,
      recorded_by_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      duration_seconds INTEGER NOT NULL,
      steady_forward_seconds INTEGER NOT NULL,
      approximate_blink_count INTEGER,
      signal_quality TEXT NOT NULL,
      notes TEXT NOT NULL DEFAULT '',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);
}

function getPoolEntry(connectionString: string): { pool: Pool; init: () => Promise<void> } {
  let entry = pools.get(connectionString);
  if (!entry) {
    const isLocal =
      connectionString.includes("127.0.0.1") ||
      connectionString.includes("localhost") ||
      connectionString.includes("sslmode=disable");
    const pool = new Pool({
      connectionString,
      max: 5,
      ssl: isLocal ? undefined : { rejectUnauthorized: false },
    });
    entry = { pool, initPromise: null };
    pools.set(connectionString, entry);
  }
  const current = entry;
  return {
    pool: current.pool,
    init: async () => {
      if (!current.initPromise) {
        current.initPromise = ensureSchema(current.pool).catch((err) => {
          current.initPromise = null;
          throw err;
        });
      }
      await current.initPromise;
    },
  };
}

export class PostgresFocusFlowStore implements FocusFlowStore {
  private readonly connectionString: string;

  constructor(connectionString: string) {
    this.connectionString = connectionString;
  }

  private async db(): Promise<Pool> {
    const entry = getPoolEntry(this.connectionString);
    await entry.init();
    return entry.pool;
  }

  async createUser(input: { email: string; name: string; password: string; role: UserRole }): Promise<UserPublic> {
    const pool = await this.db();
    const id = randomUUID();
    const email = normalizeEmail(input.email);
    const passwordHash = hashPassword(input.password);
    try {
      const res = await pool.query(
        `INSERT INTO users (id, email, name, role, password_hash)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING id, email, name, role, created_at`,
        [id, email, input.name.trim(), input.role, passwordHash],
      );
      const row = res.rows[0];
      return {
        id: row.id,
        email: row.email,
        name: row.name,
        role: row.role,
        createdAt: new Date(row.created_at).toISOString(),
      };
    } catch (error) {
      if (typeof error === "object" && error !== null && (error as { code?: string }).code === "23505") {
        throw new Error("DUPLICATE_EMAIL");
      }
      throw error;
    }
  }

  async verifyUserCredentials(email: string, password: string): Promise<UserPublic | null> {
    const pool = await this.db();
    const res = await pool.query(
      `SELECT id, email, name, role, password_hash, created_at FROM users WHERE email = $1`,
      [normalizeEmail(email)],
    );
    const row = res.rows[0];
    if (!row || !verifyPassword(password, row.password_hash)) return null;
    return {
      id: row.id,
      email: row.email,
      name: row.name,
      role: row.role,
      createdAt: new Date(row.created_at).toISOString(),
    };
  }

  async createAuthSession(userId: string, tokenHash: string, expiresAt: Date): Promise<void> {
    const pool = await this.db();
    await pool.query(
      `INSERT INTO auth_sessions (token_hash, user_id, expires_at) VALUES ($1, $2, $3)`,
      [tokenHash, userId, expiresAt.toISOString()],
    );
  }

  async getUserBySessionTokenHash(tokenHash: string): Promise<UserPublic | null> {
    const pool = await this.db();
    const res = await pool.query(
      `SELECT u.id, u.email, u.name, u.role, u.created_at, s.expires_at
       FROM auth_sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = $1`,
      [tokenHash],
    );
    const row = res.rows[0];
    if (!row) return null;
    if (new Date(row.expires_at).getTime() <= Date.now()) {
      await pool.query(`DELETE FROM auth_sessions WHERE token_hash = $1`, [tokenHash]);
      return null;
    }
    return {
      id: row.id,
      email: row.email,
      name: row.name,
      role: row.role,
      createdAt: new Date(row.created_at).toISOString(),
    };
  }

  async deleteAuthSession(tokenHash: string): Promise<void> {
    const pool = await this.db();
    await pool.query(`DELETE FROM auth_sessions WHERE token_hash = $1`, [tokenHash]);
  }

  async createLearner(ownerUserId: string, learnerCode: string): Promise<LearnerProfile> {
    const pool = await this.db();
    const id = randomUUID();
    const shareCode = generateShareCode();
    const res = await pool.query(
      `INSERT INTO learner_profiles (id, owner_user_id, learner_code, share_code)
       VALUES ($1, $2, $3, $4)
       RETURNING id, owner_user_id, learner_code, share_code, created_at`,
      [id, ownerUserId, learnerCode, shareCode],
    );
    const row = res.rows[0];
    return {
      id: row.id,
      ownerUserId: row.owner_user_id,
      learnerCode: row.learner_code,
      shareCode: row.share_code,
      createdAt: new Date(row.created_at).toISOString(),
      accessRole: "owner",
    };
  }

  async listLearnersForUser(user: UserPublic): Promise<LearnerProfile[]> {
    const pool = await this.db();
    const res = await pool.query(
      `SELECT l.id, l.owner_user_id, l.learner_code, l.share_code, l.created_at,
              CASE WHEN l.owner_user_id = $1 THEN 'owner' ELSE 'clinician' END AS access_role
       FROM learner_profiles l
       LEFT JOIN clinician_access ca ON ca.learner_id = l.id AND ca.clinician_user_id = $1
       WHERE l.owner_user_id = $1 OR ($2 = 'clinician' AND ca.clinician_user_id IS NOT NULL)
       ORDER BY l.created_at DESC`,
      [user.id, user.role],
    );
    return res.rows.map((row) => ({
      id: row.id,
      ownerUserId: row.owner_user_id,
      learnerCode: row.learner_code,
      shareCode: row.share_code,
      createdAt: new Date(row.created_at).toISOString(),
      accessRole: row.access_role,
    }));
  }

  async getLearnerForUser(learnerId: string, user: UserPublic): Promise<LearnerProfile | null> {
    const pool = await this.db();
    const res = await pool.query(
      `SELECT l.id, l.owner_user_id, l.learner_code, l.share_code, l.created_at,
              CASE WHEN l.owner_user_id = $2 THEN 'owner' ELSE 'clinician' END AS access_role
       FROM learner_profiles l
       LEFT JOIN clinician_access ca ON ca.learner_id = l.id AND ca.clinician_user_id = $2
       WHERE l.id = $1 AND (l.owner_user_id = $2 OR ($3 = 'clinician' AND ca.clinician_user_id IS NOT NULL))`,
      [learnerId, user.id, user.role],
    );
    const row = res.rows[0];
    if (!row) return null;
    return {
      id: row.id,
      ownerUserId: row.owner_user_id,
      learnerCode: row.learner_code,
      shareCode: row.share_code,
      createdAt: new Date(row.created_at).toISOString(),
      accessRole: row.access_role,
    };
  }

  async deleteLearner(learnerId: string, ownerUserId: string): Promise<boolean> {
    const pool = await this.db();
    const res = await pool.query(
      `DELETE FROM learner_profiles WHERE id = $1 AND owner_user_id = $2`,
      [learnerId, ownerUserId],
    );
    return (res.rowCount ?? 0) > 0;
  }

  async claimLearnerByShareCode(clinicianUserId: string, shareCode: string): Promise<LearnerProfile | null> {
    const pool = await this.db();
    const res = await pool.query(
      `SELECT id, owner_user_id, learner_code, share_code, created_at
       FROM learner_profiles WHERE share_code = $1`,
      [shareCode.trim().toUpperCase()],
    );
    const row = res.rows[0];
    if (!row) return null;
    if (row.owner_user_id !== clinicianUserId) {
      await pool.query(
        `INSERT INTO clinician_access (learner_id, clinician_user_id)
         VALUES ($1, $2)
         ON CONFLICT DO NOTHING`,
        [row.id, clinicianUserId],
      );
    }
    return {
      id: row.id,
      ownerUserId: row.owner_user_id,
      learnerCode: row.learner_code,
      shareCode: row.share_code,
      createdAt: new Date(row.created_at).toISOString(),
      accessRole: row.owner_user_id === clinicianUserId ? "owner" : "clinician",
    };
  }

  async listSharedClinicians(learnerId: string, ownerUserId: string): Promise<SharedClinician[] | null> {
    const pool = await this.db();
    const check = await pool.query(
      `SELECT 1 FROM learner_profiles WHERE id = $1 AND owner_user_id = $2`,
      [learnerId, ownerUserId],
    );
    if (check.rowCount === 0) return null;
    const res = await pool.query(
      `SELECT u.id AS clinician_user_id, u.name, u.email, ca.granted_at
       FROM clinician_access ca
       JOIN users u ON u.id = ca.clinician_user_id
       WHERE ca.learner_id = $1
       ORDER BY ca.granted_at DESC`,
      [learnerId],
    );
    return res.rows.map((row) => ({
      clinicianUserId: row.clinician_user_id,
      name: row.name,
      email: row.email,
      grantedAt: new Date(row.granted_at).toISOString(),
    }));
  }

  async revokeClinicianAccess(learnerId: string, ownerUserId: string, clinicianUserId: string): Promise<boolean> {
    const pool = await this.db();
    const res = await pool.query(
      `DELETE FROM clinician_access ca
       USING learner_profiles l
       WHERE ca.learner_id = l.id AND l.id = $1 AND l.owner_user_id = $2 AND ca.clinician_user_id = $3`,
      [learnerId, ownerUserId, clinicianUserId],
    );
    return (res.rowCount ?? 0) > 0;
  }

  async createSessionSummary(
    learnerId: string,
    recordedByUserId: string,
    input: CreateSessionInput,
  ): Promise<SessionSummary> {
    const pool = await this.db();
    const id = randomUUID();
    const res = await pool.query(
      `INSERT INTO session_summaries
        (id, learner_id, recorded_by_user_id, duration_seconds, steady_forward_seconds, approximate_blink_count, signal_quality, notes)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING id, learner_id, recorded_by_user_id, duration_seconds, steady_forward_seconds, approximate_blink_count, signal_quality, notes, created_at`,
      [
        id,
        learnerId,
        recordedByUserId,
        input.durationSeconds,
        input.steadyForwardSeconds,
        input.approximateBlinkCount,
        input.signalQuality,
        input.notes,
      ],
    );
    const row = res.rows[0];
    return {
      id: row.id,
      learnerId: row.learner_id,
      recordedByUserId: row.recorded_by_user_id,
      durationSeconds: row.duration_seconds,
      steadyForwardSeconds: row.steady_forward_seconds,
      approximateBlinkCount: row.approximate_blink_count,
      signalQuality: row.signal_quality,
      notes: row.notes,
      createdAt: new Date(row.created_at).toISOString(),
    };
  }

  async listSessionSummaries(learnerId: string): Promise<SessionSummary[]> {
    const pool = await this.db();
    const res = await pool.query(
      `SELECT id, learner_id, recorded_by_user_id, duration_seconds, steady_forward_seconds, approximate_blink_count, signal_quality, notes, created_at
       FROM session_summaries WHERE learner_id = $1 ORDER BY created_at DESC`,
      [learnerId],
    );
    return res.rows.map((row) => ({
      id: row.id,
      learnerId: row.learner_id,
      recordedByUserId: row.recorded_by_user_id,
      durationSeconds: row.duration_seconds,
      steadyForwardSeconds: row.steady_forward_seconds,
      approximateBlinkCount: row.approximate_blink_count,
      signalQuality: row.signal_quality,
      notes: row.notes,
      createdAt: new Date(row.created_at).toISOString(),
    }));
  }

  async deleteSessionSummary(sessionId: string, ownerUserId: string): Promise<boolean> {
    const pool = await this.db();
    const res = await pool.query(
      `DELETE FROM session_summaries s
       USING learner_profiles l
       WHERE s.learner_id = l.id AND s.id = $1 AND l.owner_user_id = $2`,
      [sessionId, ownerUserId],
    );
    return (res.rowCount ?? 0) > 0;
  }
}
