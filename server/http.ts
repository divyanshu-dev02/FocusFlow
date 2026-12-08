import express, { type ErrorRequestHandler } from "express";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { extname, isAbsolute, relative, resolve } from "node:path";
import {
  containsObviousIdentifier,
  createChatCompletionsRequest,
  createResponsesRequest,
  extractChatCompletionReflection,
  extractAgentReflection,
  validateAgentInput,
} from "./agent.js";
import { handleAccountApiRoute } from "./routes.js";
import { PostgresFocusFlowStore, type FocusFlowStore } from "./store.js";

type Environment = Record<string, string | undefined>;

interface ServerOptions {
  env?: Environment;
  fetcher?: typeof fetch;
  now?: () => number;
  staticDirectory?: string;
  store?: FocusFlowStore;
}

interface RateWindow {
  startedAt: number;
  count: number;
}

interface AgentProviderConfig {
  provider: "groq" | "openai";
  apiKey: string;
  model: string;
}

const MAX_BODY_BYTES = 8_192;
const RATE_LIMIT = 5;
const RATE_WINDOW_MS = 60_000;
const MAX_RATE_ENTRIES = 10_000;

const MIME_TYPES: Record<string, string> = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".ico": "image/x-icon",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".wasm": "application/wasm",
};

function setSecurityHeaders(response: ServerResponse): void {
  response.setHeader("X-Content-Type-Options", "nosniff");
  response.setHeader("X-Frame-Options", "DENY");
  response.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  response.setHeader("Permissions-Policy", "camera=(self), microphone=(), geolocation=()");
  response.setHeader(
    "Content-Security-Policy",
    "default-src 'self'; script-src 'self' 'wasm-unsafe-eval' https://cdn.jsdelivr.net; style-src 'self'; img-src 'self' data:; connect-src 'self' https://cdn.jsdelivr.net https://storage.googleapis.com https://*.supabase.co; media-src 'self' blob:; worker-src 'self' blob:; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'",
  );
}

function sendJson(response: ServerResponse, status: number, body: object): void {
  response.statusCode = status;
  response.setHeader("Content-Type", "application/json; charset=utf-8");
  response.setHeader("Cache-Control", "no-store");
  response.end(JSON.stringify(body));
}

function getAgentProviderConfig(env: Environment): AgentProviderConfig | null {
  const provider = (env.AI_PROVIDER?.trim().toLowerCase() || "openai");
  if (provider === "groq") {
    const apiKey = env.GROQ_API_KEY?.trim();
    const model = env.GROQ_MODEL?.trim() || "openai/gpt-oss-20b";
    return apiKey ? { provider, apiKey, model } : null;
  }
  if (provider === "openai") {
    const apiKey = env.OPENAI_API_KEY?.trim();
    const model = env.OPENAI_MODEL?.trim();
    return apiKey && model ? { provider, apiKey, model } : null;
  }
  return null;
}

async function readRequestBody(request: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let length = 0;
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    length += buffer.length;
    if (length > MAX_BODY_BYTES) throw new RangeError("Request body exceeds limit");
    chunks.push(buffer);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown;
}

function isRateLimited(
  address: string,
  rateWindows: Map<string, RateWindow>,
  now: number,
): boolean {
  const existing = rateWindows.get(address);
  if (!existing && rateWindows.size >= MAX_RATE_ENTRIES) {
    for (const [key, window] of rateWindows) {
      if (now - window.startedAt >= RATE_WINDOW_MS) rateWindows.delete(key);
    }
    if (rateWindows.size >= MAX_RATE_ENTRIES) return true;
  }
  if (!existing || now - existing.startedAt >= RATE_WINDOW_MS) {
    rateWindows.set(address, { startedAt: now, count: 1 });
    return false;
  }
  if (existing.count >= RATE_LIMIT) return true;
  existing.count += 1;
  return false;
}

async function serveStatic(
  pathname: string,
  response: ServerResponse,
  staticDirectory: string,
): Promise<void> {
  let decodedPath: string;
  try {
    decodedPath = decodeURIComponent(pathname);
  } catch {
    sendJson(response, 400, { error: "Invalid URL path." });
    return;
  }
  const relativePath = decodedPath === "/" ? "index.html" : decodedPath.replace(/^\/+/, "");
  const filePath = resolve(staticDirectory, relativePath);
  const pathFromRoot = relative(staticDirectory, filePath);
  if (pathFromRoot.startsWith("..") || isAbsolute(pathFromRoot)) {
    sendJson(response, 403, { error: "Forbidden." });
    return;
  }

  let resolvedPath = filePath;
  try {
    if (!(await stat(resolvedPath)).isFile()) throw new Error("Not a file");
  } catch {
    if (extname(relativePath)) {
      sendJson(response, 404, { error: "Not found." });
      return;
    }
    resolvedPath = resolve(staticDirectory, "index.html");
  }

  try {
    const file = await readFile(resolvedPath);
    response.statusCode = 200;
    response.setHeader("Content-Type", MIME_TYPES[extname(resolvedPath)] ?? "application/octet-stream");
    response.setHeader("Cache-Control", extname(resolvedPath) === ".html" ? "no-cache" : "public, max-age=3600");
    response.end(response.req.method === "HEAD" ? undefined : file);
  } catch {
    sendJson(response, 404, { error: "Not found." });
  }
}

async function handleAgentRequest(
  request: IncomingMessage,
  response: ServerResponse,
  options: Required<Pick<ServerOptions, "env" | "fetcher" | "now">>,
  rateWindows: Map<string, RateWindow>,
  allowedOrigin: string,
): Promise<void> {
  if (request.headers.origin !== allowedOrigin) {
    sendJson(response, 403, { error: "Request origin is not allowed." });
    return;
  }
  const config = getAgentProviderConfig(options.env);
  if (!config) {
    sendJson(response, 503, { error: "The AI companion is not configured for this deployment." });
    return;
  }
  const address = request.socket.remoteAddress ?? "unknown";
  if (isRateLimited(address, rateWindows, options.now())) {
    sendJson(response, 429, { error: "AI request limit reached. Try again shortly." });
    return;
  }
  if (request.headers["content-type"]?.split(";")[0]?.trim() !== "application/json") {
    sendJson(response, 415, { error: "Send a JSON request." });
    return;
  }

  let body: unknown;
  try {
    body = await readRequestBody(request);
  } catch (error) {
    const tooLarge = error instanceof RangeError;
    sendJson(response, tooLarge ? 413 : 400, {
      error: tooLarge ? "Request is too large." : "Request must contain valid JSON.",
    });
    return;
  }

  const input = validateAgentInput(body);
  if (!input) {
    const rawContext =
      typeof body === "object" && body !== null && typeof (body as Record<string, unknown>).context === "string"
        ? ((body as Record<string, unknown>).context as string)
        : "";
    sendJson(response, 400, {
      error: containsObviousIdentifier(rawContext)
        ? "Please remove email addresses or phone numbers before submitting."
        : "Enter a short, non-identifying prompt and confirm you have permission to share it.",
    });
    return;
  }

  try {
    const isGroq = config.provider === "groq";
    const providerResponse = await options.fetcher(
      isGroq
        ? "https://api.groq.com/openai/v1/chat/completions"
        : "https://api.openai.com/v1/responses",
      {
      method: "POST",
      headers: {
        Authorization: `Bearer ${config.apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(
        isGroq
          ? createChatCompletionsRequest(input.context, config.model, input.focusArea)
          : createResponsesRequest(input.context, config.model, input.focusArea),
      ),
      signal: AbortSignal.timeout(25_000),
      },
    );
    if (!providerResponse.ok) {
      sendJson(response, 502, { error: "The AI provider could not complete this request." });
      return;
    }
    const providerBody: unknown = await providerResponse.json();
    const reflection = isGroq
      ? extractChatCompletionReflection(providerBody)
      : extractAgentReflection(providerBody);
    if (!reflection) {
      sendJson(response, 502, { error: "The AI provider returned an unusable response. Please try again." });
      return;
    }
    sendJson(response, 200, reflection);
  } catch (error) {
    const timedOut = error instanceof DOMException && error.name === "TimeoutError";
    sendJson(response, timedOut ? 504 : 502, {
      error: timedOut ? "The AI request timed out. Please try again." : "The AI service is temporarily unavailable.",
    });
  }
}

export function resolveAllowedOrigin(env: Environment): string {
  const configured = env.APP_ORIGIN?.trim();
  if (configured) return configured;
  const vercelUrl = env.VERCEL_URL?.trim();
  if (vercelUrl) return `https://${vercelUrl}`;
  return "http://127.0.0.1:4173";
}

function resolveStore(serverOptions: ServerOptions, env: Environment): FocusFlowStore | null {
  if (serverOptions.store) return serverOptions.store;
  const databaseUrl = env.DATABASE_URL?.trim();
  return databaseUrl ? new PostgresFocusFlowStore(databaseUrl) : null;
}

export function handleHealthRequest(
  response: ServerResponse,
  env: Environment = process.env,
  hasStore = Boolean(env.DATABASE_URL?.trim()),
): void {
  setSecurityHeaders(response);
  const config = getAgentProviderConfig(env);
  sendJson(response, 200, {
    status: "ok",
    agentConfigured: config !== null,
    providerLabel: config ? (config.provider === "groq" ? "Groq" : "OpenAI") : null,
    authConfigured: hasStore,
  });
}

const sharedRateWindows = new Map<string, RateWindow>();

export async function handleAgentReflectionEndpoint(
  request: IncomingMessage,
  response: ServerResponse,
  serverOptions: ServerOptions = {},
  rateWindows: Map<string, RateWindow> = sharedRateWindows,
): Promise<void> {
  setSecurityHeaders(response);
  if (request.method !== "POST") {
    response.setHeader("Allow", "POST");
    sendJson(response, 405, { error: "Method not allowed." });
    return;
  }
  const options = {
    env: serverOptions.env ?? process.env,
    fetcher: serverOptions.fetcher ?? fetch,
    now: serverOptions.now ?? Date.now,
  };
  await handleAgentRequest(request, response, options, rateWindows, resolveAllowedOrigin(options.env));
}

export async function handleAccountEndpoint(
  request: IncomingMessage,
  response: ServerResponse,
  serverOptions: ServerOptions = {},
): Promise<void> {
  setSecurityHeaders(response);
  let url: URL;
  try {
    url = new URL(request.url ?? "/", `http://${request.headers.host ?? "localhost"}`);
  } catch {
    sendJson(response, 400, { error: "Invalid request URL." });
    return;
  }
  const env = serverOptions.env ?? process.env;
  const allowedOrigin = resolveAllowedOrigin(env);
  const store = resolveStore(serverOptions, env);
  const handled = await handleAccountApiRoute(url.pathname, request, response, store, {
    sendJson,
    readJsonBody: readRequestBody,
    allowedOrigin,
    isSecureCookie: allowedOrigin.startsWith("https://"),
  });
  if (!handled) {
    sendJson(response, 404, { error: "Not found." });
  }
}

export function createAppServer(serverOptions: ServerOptions = {}): Server {
  const options = {
    env: serverOptions.env ?? process.env,
    fetcher: serverOptions.fetcher ?? fetch,
    now: serverOptions.now ?? Date.now,
    store: serverOptions.store,
  };
  const staticDirectory = resolve(serverOptions.staticDirectory ?? "dist");
  const rateWindows = new Map<string, RateWindow>();
  const store = resolveStore(options, options.env);

  const app = express();
  app.disable("x-powered-by");
  app.use(async (request, response) => {
    setSecurityHeaders(response);
    let url: URL;
    try {
      url = new URL(request.url ?? "/", `http://${request.headers.host ?? "localhost"}`);
    } catch {
      sendJson(response, 400, { error: "Invalid request URL." });
      return;
    }

    if (url.pathname === "/api/health" && request.method === "GET") {
      handleHealthRequest(response, options.env, store !== null);
      return;
    }
    if (url.pathname === "/api/agent/reflection") {
      await handleAgentReflectionEndpoint(request, response, options, rateWindows);
      return;
    }
    const allowedOrigin = resolveAllowedOrigin(options.env);
    if (
      await handleAccountApiRoute(url.pathname, request, response, store, {
        sendJson,
        readJsonBody: readRequestBody,
        allowedOrigin,
        isSecureCookie: allowedOrigin.startsWith("https://"),
      })
    ) {
      return;
    }
    if (url.pathname.startsWith("/api/")) {
      sendJson(response, 404, { error: "Not found." });
      return;
    }
    if (request.method !== "GET" && request.method !== "HEAD") {
      sendJson(response, 405, { error: "Method not allowed." });
      return;
    }
    await serveStatic(url.pathname, response, staticDirectory);
  });

  const handleError: ErrorRequestHandler = (_error, _request, response, next) => {
    if (response.headersSent) {
      next(_error);
      return;
    }
    sendJson(response, 500, { error: "The service could not complete this request." });
  };
  app.use(handleError);
  return createServer(app);
}
