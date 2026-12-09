import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { extname, isAbsolute, relative, resolve } from "node:path";
import { validateAgentInput } from "./agent.js";
import {
  getAgentProviderConfig,
  requestAgentReflection,
  type Environment,
} from "./agent-provider.js";


interface ServerOptions {
  env?: Environment;
  fetcher?: typeof fetch;
  now?: () => number;
  staticDirectory?: string;
}

interface RateWindow {
  startedAt: number;
  count: number;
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
    "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; img-src 'self' data:; connect-src 'self' https://cdn.jsdelivr.net https://storage.googleapis.com; media-src 'self' blob:; worker-src 'self' blob:; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'",
  );
}

function sendJson(response: ServerResponse, status: number, body: object): void {
  response.statusCode = status;
  response.setHeader("Content-Type", "application/json; charset=utf-8");
  response.setHeader("Cache-Control", "no-store");
  response.end(JSON.stringify(body));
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
    sendJson(response, 400, {
      error: "Enter a short, non-identifying prompt and confirm you have permission to share it.",
    });
    return;
  }

  const result = await requestAgentReflection(input.context, config, options.fetcher);
  sendJson(response, result.ok ? 200 : result.status, result.ok ? result.reflection : { error: result.error });
}

export function createAppServer(serverOptions: ServerOptions = {}): Server {
  const options = {
    env: serverOptions.env ?? process.env,
    fetcher: serverOptions.fetcher ?? fetch,
    now: serverOptions.now ?? Date.now,
  };
  const staticDirectory = resolve(serverOptions.staticDirectory ?? "dist");
  const allowedOrigin = options.env.APP_ORIGIN ?? "http://127.0.0.1:4173";
  const rateWindows = new Map<string, RateWindow>();

  return createServer(async (request, response) => {
    setSecurityHeaders(response);
    let url: URL;
    try {
      url = new URL(request.url ?? "/", `http://${request.headers.host ?? "localhost"}`);
    } catch {
      sendJson(response, 400, { error: "Invalid request URL." });
      return;
    }

    if (url.pathname === "/api/health" && request.method === "GET") {
      const agentConfig = getAgentProviderConfig(options.env);
      sendJson(response, 200, {
        status: "ok",
        agentConfigured: agentConfig !== null,
        aiProvider: agentConfig?.provider ?? null,
      });
      return;
    }
    if (url.pathname === "/api/agent/reflection") {
      if (request.method !== "POST") {
        response.setHeader("Allow", "POST");
        sendJson(response, 405, { error: "Method not allowed." });
        return;
      }
      await handleAgentRequest(request, response, options, rateWindows, allowedOrigin);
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
}
