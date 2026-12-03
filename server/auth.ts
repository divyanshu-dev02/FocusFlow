import { createHash, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";

export type UserRole = "caregiver" | "clinician";

export const SESSION_COOKIE_NAME = "focusflow_session";
export const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1_000;

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function validateRegisterInput(body: unknown): {
  email: string;
  name: string;
  password: string;
  role: UserRole;
} | null {
  if (typeof body !== "object" || body === null) return null;
  const candidate = body as Record<string, unknown>;
  if (
    typeof candidate.email !== "string" ||
    typeof candidate.name !== "string" ||
    typeof candidate.password !== "string"
  ) {
    return null;
  }
  const email = normalizeEmail(candidate.email);
  const name = candidate.name.trim();
  const password = candidate.password;
  const role: UserRole = candidate.role === "clinician" ? "clinician" : candidate.role === "caregiver" ? "caregiver" : ("" as UserRole);

  if (!EMAIL_REGEX.test(email) || email.length > 254) return null;
  if (name.length < 2 || name.length > 80) return null;
  if (password.length < 8 || password.length > 128) return null;
  if (role !== "caregiver" && role !== "clinician") return null;

  return { email, name, password, role };
}

export function validateLoginInput(body: unknown): { email: string; password: string } | null {
  if (typeof body !== "object" || body === null) return null;
  const candidate = body as Record<string, unknown>;
  if (typeof candidate.email !== "string" || typeof candidate.password !== "string") return null;
  const email = normalizeEmail(candidate.email);
  if (!EMAIL_REGEX.test(email) || candidate.password.length < 1 || candidate.password.length > 128) {
    return null;
  }
  return { email, password: candidate.password };
}

export function hashPassword(password: string): string {
  const salt = randomBytes(16).toString("hex");
  const derived = scryptSync(password, salt, 64).toString("hex");
  return `scrypt:${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(":");
  if (parts.length !== 3 || parts[0] !== "scrypt") return false;
  const [, salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;
  try {
    const derived = scryptSync(password, salt, 64);
    const expected = Buffer.from(expectedHex, "hex");
    if (derived.length !== expected.length) return false;
    return timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

export function generateSessionToken(): string {
  return randomBytes(32).toString("base64url");
}

export function hashSessionToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  if (!cookieHeader) return {};
  const result: Record<string, string> = {};
  for (const part of cookieHeader.split(";")) {
    const idx = part.indexOf("=");
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const rawValue = part.slice(idx + 1).trim();
    try {
      result[key] = decodeURIComponent(rawValue);
    } catch {
      result[key] = rawValue;
    }
  }
  return result;
}

export function buildSessionCookie(token: string, secure: boolean): string {
  const maxAge = Math.floor(SESSION_TTL_MS / 1_000);
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    "HttpOnly",
    "Path=/",
    "SameSite=Lax",
    `Max-Age=${maxAge}`,
  ];
  if (secure) parts.push("Secure");
  return parts.join("; ");
}

export function buildClearSessionCookie(secure: boolean): string {
  const parts = [
    `${SESSION_COOKIE_NAME}=`,
    "HttpOnly",
    "Path=/",
    "SameSite=Lax",
    "Max-Age=0",
  ];
  if (secure) parts.push("Secure");
  return parts.join("; ");
}
