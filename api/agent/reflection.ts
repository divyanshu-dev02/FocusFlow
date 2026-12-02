import { validateAgentInput } from "../../server/agent.js";
import {
  getAgentProviderConfig,
  requestAgentReflection,
} from "../../server/agent-provider.js";

const MAX_BODY_BYTES = 8_192;
const RATE_LIMIT = 5;
const RATE_WINDOW_MS = 60_000;
const MAX_RATE_ENTRIES = 10_000;
const rateWindows = new Map<string, { startedAt: number; count: number }>();

function response(status: number, body: object): Response {
  return Response.json(body, {
    status,
    headers: {
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

function isRateLimited(address: string, now: number): boolean {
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

async function readJsonBody(request: Request): Promise<unknown> {
  const reader = request.body?.getReader();
  if (!reader) throw new SyntaxError("Missing request body");
  const chunks: Uint8Array[] = [];
  let length = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    length += value.byteLength;
    if (length > MAX_BODY_BYTES) {
      await reader.cancel();
      throw new RangeError("Request body exceeds limit");
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return JSON.parse(new TextDecoder().decode(bytes)) as unknown;
}

export default {
  async fetch(request: Request): Promise<Response> {
    if (request.method !== "POST") {
      return response(405, { error: "Method not allowed." });
    }

    const url = new URL(request.url);
    const allowedOrigin = process.env.APP_ORIGIN?.trim() || url.origin;
    if (request.headers.get("origin") !== allowedOrigin) {
      return response(403, { error: "Request origin is not allowed." });
    }

    const config = getAgentProviderConfig();
    if (!config) {
      return response(503, { error: "The AI companion is not configured for this deployment." });
    }

    const forwardedFor = request.headers.get("x-forwarded-for");
    const address = forwardedFor?.split(",")[0]?.trim() || "unknown";
    if (isRateLimited(address, Date.now())) {
      return response(429, { error: "AI request limit reached. Try again shortly." });
    }

    if (request.headers.get("content-type")?.split(";")[0]?.trim() !== "application/json") {
      return response(415, { error: "Send a JSON request." });
    }

    const contentLength = Number(request.headers.get("content-length"));
    if (Number.isFinite(contentLength) && contentLength > MAX_BODY_BYTES) {
      return response(413, { error: "Request is too large." });
    }

    let body: unknown;
    try {
      body = await readJsonBody(request);
    } catch (error) {
      const tooLarge = error instanceof RangeError;
      return response(tooLarge ? 413 : 400, {
        error: tooLarge ? "Request is too large." : "Request must contain valid JSON.",
      });
    }

    const input = validateAgentInput(body);
    if (!input) {
      return response(400, {
        error: "Enter a short, non-identifying prompt and confirm you have permission to share it.",
      });
    }

    const result = await requestAgentReflection(input.context, config);
    return response(result.ok ? 200 : result.status, result.ok ? result.reflection : { error: result.error });
  },
};
