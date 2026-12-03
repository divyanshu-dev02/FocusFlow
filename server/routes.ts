import type { IncomingMessage, ServerResponse } from "node:http";
import {
  buildClearSessionCookie,
  buildSessionCookie,
  generateSessionToken,
  hashSessionToken,
  parseCookies,
  SESSION_COOKIE_NAME,
  SESSION_TTL_MS,
  validateLoginInput,
  validateRegisterInput,
} from "./auth.js";
import {
  computeProgressSummary,
  validateLearnerCode,
  validateSessionInput,
  type FocusFlowStore,
  type UserPublic,
} from "./store.js";

export interface RouteHelpers {
  sendJson: (response: ServerResponse, status: number, body: object) => void;
  readJsonBody: (request: IncomingMessage) => Promise<unknown>;
  allowedOrigin: string;
  isSecureCookie: boolean;
}

async function getAuthenticatedUser(
  request: IncomingMessage,
  store: FocusFlowStore,
): Promise<{ user: UserPublic; tokenHash: string } | null> {
  const cookies = parseCookies(request.headers.cookie);
  const token = cookies[SESSION_COOKIE_NAME];
  if (!token) return null;
  const tokenHash = hashSessionToken(token);
  const user = await store.getUserBySessionTokenHash(tokenHash);
  return user ? { user, tokenHash } : null;
}

function checkMutationOrigin(
  request: IncomingMessage,
  response: ServerResponse,
  helpers: RouteHelpers,
): boolean {
  if (request.headers.origin !== helpers.allowedOrigin) {
    helpers.sendJson(response, 403, { error: "Request origin is not allowed." });
    return false;
  }
  return true;
}

async function parseJsonOrReply(
  request: IncomingMessage,
  response: ServerResponse,
  helpers: RouteHelpers,
): Promise<unknown | undefined> {
  if (request.headers["content-type"]?.split(";")[0]?.trim() !== "application/json") {
    helpers.sendJson(response, 415, { error: "Send a JSON request." });
    return undefined;
  }
  try {
    return await helpers.readJsonBody(request);
  } catch (error) {
    const tooLarge = error instanceof RangeError;
    helpers.sendJson(response, tooLarge ? 413 : 400, {
      error: tooLarge ? "Request is too large." : "Request must contain valid JSON.",
    });
    return undefined;
  }
}

export async function handleAccountApiRoute(
  pathname: string,
  request: IncomingMessage,
  response: ServerResponse,
  store: FocusFlowStore | null,
  helpers: RouteHelpers,
): Promise<boolean> {
  if (
    !pathname.startsWith("/api/auth/") &&
    pathname !== "/api/learners" &&
    !pathname.startsWith("/api/learners/") &&
    !pathname.startsWith("/api/sessions/")
  ) {
    return false;
  }

  if (!store) {
    helpers.sendJson(response, 503, {
      error: "Accounts and cloud session summaries are not configured for this deployment.",
    });
    return true;
  }

  if (pathname === "/api/auth/me" && request.method === "GET") {
    const auth = await getAuthenticatedUser(request, store);
    helpers.sendJson(response, 200, { user: auth?.user ?? null });
    return true;
  }

  if (pathname === "/api/auth/register" && request.method === "POST") {
    if (!checkMutationOrigin(request, response, helpers)) return true;
    const body = await parseJsonOrReply(request, response, helpers);
    if (body === undefined) return true;
    const input = validateRegisterInput(body);
    if (!input) {
      helpers.sendJson(response, 400, {
        error: "Enter a valid name, email, role (caregiver or clinician), and password (8+ chars).",
      });
      return true;
    }
    try {
      const user = await store.createUser(input);
      const token = generateSessionToken();
      await store.createAuthSession(user.id, hashSessionToken(token), new Date(Date.now() + SESSION_TTL_MS));
      response.setHeader("Set-Cookie", buildSessionCookie(token, helpers.isSecureCookie));
      helpers.sendJson(response, 201, { user });
    } catch (error) {
      if (error instanceof Error && error.message === "DUPLICATE_EMAIL") {
        helpers.sendJson(response, 409, { error: "An account with this email already exists." });
      } else {
        helpers.sendJson(response, 500, { error: "Could not create account." });
      }
    }
    return true;
  }

  if (pathname === "/api/auth/login" && request.method === "POST") {
    if (!checkMutationOrigin(request, response, helpers)) return true;
    const body = await parseJsonOrReply(request, response, helpers);
    if (body === undefined) return true;
    const input = validateLoginInput(body);
    if (!input) {
      helpers.sendJson(response, 400, { error: "Enter a valid email and password." });
      return true;
    }
    const user = await store.verifyUserCredentials(input.email, input.password);
    if (!user) {
      helpers.sendJson(response, 401, { error: "Invalid email or password." });
      return true;
    }
    const token = generateSessionToken();
    await store.createAuthSession(user.id, hashSessionToken(token), new Date(Date.now() + SESSION_TTL_MS));
    response.setHeader("Set-Cookie", buildSessionCookie(token, helpers.isSecureCookie));
    helpers.sendJson(response, 200, { user });
    return true;
  }

  if (pathname === "/api/auth/logout" && request.method === "POST") {
    if (!checkMutationOrigin(request, response, helpers)) return true;
    const auth = await getAuthenticatedUser(request, store);
    if (auth) await store.deleteAuthSession(auth.tokenHash);
    response.setHeader("Set-Cookie", buildClearSessionCookie(helpers.isSecureCookie));
    helpers.sendJson(response, 200, { ok: true });
    return true;
  }

  const auth = await getAuthenticatedUser(request, store);
  if (!auth) {
    helpers.sendJson(response, 401, { error: "Sign in to access saved learner summaries." });
    return true;
  }

  if (pathname === "/api/learners" && request.method === "GET") {
    const learners = await store.listLearnersForUser(auth.user);
    helpers.sendJson(response, 200, { learners });
    return true;
  }

  if (pathname === "/api/learners" && request.method === "POST") {
    if (!checkMutationOrigin(request, response, helpers)) return true;
    const body = await parseJsonOrReply(request, response, helpers);
    if (body === undefined) return true;
    const learnerCode = validateLearnerCode(
      typeof body === "object" && body !== null ? (body as Record<string, unknown>).learnerCode : undefined,
    );
    if (!learnerCode) {
      helpers.sendJson(response, 400, {
        error: "Enter a short pseudonymized learner code (2-32 letters, numbers, - or _).",
      });
      return true;
    }
    const learner = await store.createLearner(auth.user.id, learnerCode);
    helpers.sendJson(response, 201, { learner });
    return true;
  }

  if (pathname === "/api/learners/claim" && request.method === "POST") {
    if (!checkMutationOrigin(request, response, helpers)) return true;
    if (auth.user.role !== "clinician") {
      helpers.sendJson(response, 403, { error: "Only clinician accounts can link a learner via share code." });
      return true;
    }
    const body = await parseJsonOrReply(request, response, helpers);
    if (body === undefined) return true;
    const shareCode =
      typeof body === "object" && body !== null && typeof (body as Record<string, unknown>).shareCode === "string"
        ? (body as Record<string, unknown>).shareCode as string
        : "";
    if (!shareCode.trim()) {
      helpers.sendJson(response, 400, { error: "Enter a learner share code." });
      return true;
    }
    const learner = await store.claimLearnerByShareCode(auth.user.id, shareCode);
    if (!learner) {
      helpers.sendJson(response, 404, { error: "No learner matched that share code." });
      return true;
    }
    helpers.sendJson(response, 200, { learner });
    return true;
  }

  const progressMatch = pathname.match(/^\/api\/learners\/([^/]+)\/progress$/);
  if (progressMatch && request.method === "GET") {
    const learner = await store.getLearnerForUser(progressMatch[1], auth.user);
    if (!learner) {
      helpers.sendJson(response, 404, { error: "Learner not found." });
      return true;
    }
    const sessions = await store.listSessionSummaries(learner.id);
    const progress = computeProgressSummary(learner, sessions);
    const sharedClinicians =
      learner.accessRole === "owner" ? await store.listSharedClinicians(learner.id, auth.user.id) : null;
    helpers.sendJson(response, 200, { learner, progress, sharedClinicians });
    return true;
  }

  const exportMatch = pathname.match(/^\/api\/learners\/([^/]+)\/export$/);
  if (exportMatch && request.method === "GET") {
    const learner = await store.getLearnerForUser(exportMatch[1], auth.user);
    if (!learner || learner.accessRole !== "owner") {
      helpers.sendJson(response, 404, { error: "Learner not found." });
      return true;
    }
    const sessions = await store.listSessionSummaries(learner.id);
    helpers.sendJson(response, 200, {
      exportedAt: new Date().toISOString(),
      learner: { id: learner.id, learnerCode: learner.learnerCode, createdAt: learner.createdAt },
      progress: computeProgressSummary(learner, sessions),
      sessions,
    });
    return true;
  }

  const sessionsCreateMatch = pathname.match(/^\/api\/learners\/([^/]+)\/sessions$/);
  if (sessionsCreateMatch && request.method === "POST") {
    if (!checkMutationOrigin(request, response, helpers)) return true;
    const learner = await store.getLearnerForUser(sessionsCreateMatch[1], auth.user);
    if (!learner || learner.accessRole !== "owner") {
      helpers.sendJson(response, 404, { error: "Learner not found or read-only." });
      return true;
    }
    const body = await parseJsonOrReply(request, response, helpers);
    if (body === undefined) return true;
    const input = validateSessionInput(body);
    if (!input) {
      helpers.sendJson(response, 400, {
        error: "Session summary is invalid or contains an email/phone identifier.",
      });
      return true;
    }
    const session = await store.createSessionSummary(learner.id, auth.user.id, input);
    helpers.sendJson(response, 201, { session });
    return true;
  }

  const revokeMatch = pathname.match(/^\/api\/learners\/([^/]+)\/clinicians\/([^/]+)$/);
  if (revokeMatch && request.method === "DELETE") {
    if (!checkMutationOrigin(request, response, helpers)) return true;
    const revoked = await store.revokeClinicianAccess(revokeMatch[1], auth.user.id, revokeMatch[2]);
    if (!revoked) {
      helpers.sendJson(response, 404, { error: "Access grant not found." });
      return true;
    }
    helpers.sendJson(response, 200, { ok: true });
    return true;
  }

  const deleteLearnerMatch = pathname.match(/^\/api\/learners\/([^/]+)$/);
  if (deleteLearnerMatch && request.method === "DELETE") {
    if (!checkMutationOrigin(request, response, helpers)) return true;
    const deleted = await store.deleteLearner(deleteLearnerMatch[1], auth.user.id);
    if (!deleted) {
      helpers.sendJson(response, 404, { error: "Learner not found." });
      return true;
    }
    helpers.sendJson(response, 200, { ok: true });
    return true;
  }

  const deleteSessionMatch = pathname.match(/^\/api\/sessions\/([^/]+)$/);
  if (deleteSessionMatch && request.method === "DELETE") {
    if (!checkMutationOrigin(request, response, helpers)) return true;
    const deleted = await store.deleteSessionSummary(deleteSessionMatch[1], auth.user.id);
    if (!deleted) {
      helpers.sendJson(response, 404, { error: "Session summary not found." });
      return true;
    }
    helpers.sendJson(response, 200, { ok: true });
    return true;
  }

  return false;
}
