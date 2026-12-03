import { afterEach, describe, expect, it, vi } from "vitest";
import { createAppServer, resolveAllowedOrigin } from "./http.js";

const allowedOrigin = "http://127.0.0.1:4173";
const output = {
  reflection: "A calm lead-in could help.",
  suggestions: [{ title: "Preview the transition", detail: "Show one simple cue before changing activities." }],
  educatorQuestion: "What cue does the learner already recognize?",
};

describe("AI API privacy and access boundaries", () => {
  let server: ReturnType<typeof createAppServer> | undefined;

  afterEach(async () => {
    if (!server?.listening) return;
    await new Promise<void>((resolve, reject) => {
      server!.close((error) => (error ? reject(error) : resolve()));
    });
    server = undefined;
  });

  async function startServer(fetcher: typeof fetch, env: Record<string, string | undefined> = {}) {
    server = createAppServer({
      env: {
        APP_ORIGIN: allowedOrigin,
        AI_PROVIDER: "openai",
        OPENAI_API_KEY: "server-only-test-secret",
        OPENAI_MODEL: "test-model",
        ...env,
      },
      fetcher,
      staticDirectory: "/nonexistent/focusflow-test-dist",
    });
    await new Promise<void>((resolve) => server!.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Could not start test server.");
    return `http://127.0.0.1:${address.port}`;
  }

  it("forwards only consented text through the server and returns validated suggestions", async () => {
    const providerFetch = vi.fn<typeof fetch>(async (url, init) => {
      expect(url).toBe("https://api.openai.com/v1/responses");
      expect(new Headers(init?.headers).get("authorization")).toBe("Bearer server-only-test-secret");
      const request = JSON.parse(String(init?.body)) as Record<string, unknown>;
      expect(request.store).toBe(false);
      expect(JSON.stringify(request)).not.toContain("video");
      expect(JSON.stringify(request)).not.toContain("camera");
      return new Response(
        JSON.stringify({
          output: [{ content: [{ type: "output_text", text: JSON.stringify(output) }] }],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });
    const baseUrl = await startServer(providerFetch);
    const response = await fetch(`${baseUrl}/api/agent/reflection`, {
      method: "POST",
      headers: { Origin: allowedOrigin, "Content-Type": "application/json" },
      body: JSON.stringify({
        context: "How can I support a calm transition?",
        consent: true,
        video: "must not be forwarded",
      }),
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(output);
    expect(providerFetch).toHaveBeenCalledOnce();
  });

  it("uses Groq chat completions with the selected model and keeps the key server-side", async () => {
    const providerFetch = vi.fn<typeof fetch>(async (url, init) => {
      expect(url).toBe("https://api.groq.com/openai/v1/chat/completions");
      expect(new Headers(init?.headers).get("authorization")).toBe("Bearer groq-test-secret");
      const request = JSON.parse(String(init?.body)) as Record<string, unknown>;
      expect(request.model).toBe("openai/gpt-oss-20b");
      expect(request).toHaveProperty("response_format.json_schema.strict", true);
      expect(JSON.stringify(request)).not.toContain("camera");
      return new Response(
        JSON.stringify({ choices: [{ message: { content: JSON.stringify(output) } }] }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });
    const baseUrl = await startServer(providerFetch, {
      AI_PROVIDER: "groq",
      GROQ_API_KEY: "groq-test-secret",
      GROQ_MODEL: "openai/gpt-oss-20b",
    });
    const response = await fetch(`${baseUrl}/api/agent/reflection`, {
      method: "POST",
      headers: { Origin: allowedOrigin, "Content-Type": "application/json" },
      body: JSON.stringify({ context: "Help with transitions", consent: true }),
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(output);
    expect(providerFetch).toHaveBeenCalledOnce();
  });

  it("rejects unconsented prompts and requests from other origins", async () => {
    const providerFetch = vi.fn<typeof fetch>();
    const baseUrl = await startServer(providerFetch);
    const unconsented = await fetch(`${baseUrl}/api/agent/reflection`, {
      method: "POST",
      headers: { Origin: allowedOrigin, "Content-Type": "application/json" },
      body: JSON.stringify({ context: "Help with transitions", consent: false }),
    });
    const crossOrigin = await fetch(`${baseUrl}/api/agent/reflection`, {
      method: "POST",
      headers: { Origin: "https://example.invalid", "Content-Type": "application/json" },
      body: JSON.stringify({ context: "Help with transitions", consent: true }),
    });

    expect(unconsented.status).toBe(400);
    expect(crossOrigin.status).toBe(403);
    expect(providerFetch).not.toHaveBeenCalled();
  });

  it("stays available without an AI key and rejects prompt requests as unconfigured", async () => {
    const providerFetch = vi.fn<typeof fetch>();
    const baseUrl = await startServer(providerFetch, { OPENAI_API_KEY: "" });
    const response = await fetch(`${baseUrl}/api/agent/reflection`, {
      method: "POST",
      headers: { Origin: allowedOrigin, "Content-Type": "application/json" },
      body: JSON.stringify({ context: "Help with transitions", consent: true }),
    });
    const health = await fetch(`${baseUrl}/api/health`);

    expect(response.status).toBe(503);
    expect(await health.json()).toMatchObject({ status: "ok", agentConfigured: false, providerLabel: null });
    expect(providerFetch).not.toHaveBeenCalled();
  });

  it("reports providerLabel in /api/health without exposing credentials", async () => {
    const providerFetch = vi.fn<typeof fetch>();
    const baseUrl = await startServer(providerFetch, {
      AI_PROVIDER: "groq",
      GROQ_API_KEY: "groq-test-secret",
      GROQ_MODEL: "openai/gpt-oss-20b",
    });
    const health = await fetch(`${baseUrl}/api/health`);
    const payload = await health.json();
    expect(health.status).toBe(200);
    expect(health.headers.get("content-security-policy")).toContain("script-src 'self' 'wasm-unsafe-eval' https://cdn.jsdelivr.net");
    expect(payload).toEqual({
      status: "ok",
      agentConfigured: true,
      providerLabel: "Groq",
      authConfigured: false,
    });
    expect(JSON.stringify(payload)).not.toContain("groq-test-secret");
  });

  it("rejects prompts containing obvious email or phone identifiers before calling provider", async () => {
    const providerFetch = vi.fn<typeof fetch>();
    const baseUrl = await startServer(providerFetch);
    const response = await fetch(`${baseUrl}/api/agent/reflection`, {
      method: "POST",
      headers: { Origin: allowedOrigin, "Content-Type": "application/json" },
      body: JSON.stringify({ context: "Email me at teacher@school.edu", consent: true }),
    });
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({
      error: "Please remove email addresses or phone numbers before submitting.",
    });
    expect(providerFetch).not.toHaveBeenCalled();
  });

  it("returns 502 on malformed provider output and 504 on timeout", async () => {
    const malformedFetch = vi.fn<typeof fetch>(async () =>
      new Response(JSON.stringify({ output: [{ content: [{ text: "not-json" }] }] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    const baseUrlMalformed = await startServer(malformedFetch);
    const malformedRes = await fetch(`${baseUrlMalformed}/api/agent/reflection`, {
      method: "POST",
      headers: { Origin: allowedOrigin, "Content-Type": "application/json" },
      body: JSON.stringify({ context: "Help with transitions", consent: true }),
    });
    expect(malformedRes.status).toBe(502);

    await new Promise<void>((resolve, reject) => server!.close((err) => (err ? reject(err) : resolve())));
    server = undefined;

    const timeoutFetch = vi.fn<typeof fetch>(async () => {
      throw new DOMException("Timed out", "TimeoutError");
    });
    const baseUrlTimeout = await startServer(timeoutFetch);
    const timeoutRes = await fetch(`${baseUrlTimeout}/api/agent/reflection`, {
      method: "POST",
      headers: { Origin: allowedOrigin, "Content-Type": "application/json" },
      body: JSON.stringify({ context: "Help with transitions", consent: true }),
    });
    expect(timeoutRes.status).toBe(504);
  });

  it("limits AI requests per address in a short window", async () => {
    const providerFetch = vi.fn<typeof fetch>(async () =>
      new Response(
        JSON.stringify({
          output: [{ content: [{ type: "output_text", text: JSON.stringify(output) }] }],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );
    const baseUrl = await startServer(providerFetch);
    const request = () =>
      fetch(`${baseUrl}/api/agent/reflection`, {
        method: "POST",
        headers: { Origin: allowedOrigin, "Content-Type": "application/json" },
        body: JSON.stringify({ context: "Help with transitions", consent: true }),
      });

    const statuses: number[] = [];
    for (let attempt = 0; attempt < 6; attempt += 1) {
      statuses.push((await request()).status);
    }

    expect(statuses).toEqual([200, 200, 200, 200, 200, 429]);
    expect(providerFetch).toHaveBeenCalledTimes(5);
  });

  it("resolves allowed origin from APP_ORIGIN or VERCEL_URL", () => {
    expect(resolveAllowedOrigin({ APP_ORIGIN: "https://focusflow-nu-sage.vercel.app" })).toBe(
      "https://focusflow-nu-sage.vercel.app",
    );
    expect(resolveAllowedOrigin({ VERCEL_URL: "focusflow-preview.vercel.app" })).toBe(
      "https://focusflow-preview.vercel.app",
    );
    expect(resolveAllowedOrigin({})).toBe("http://127.0.0.1:4173");
  });
});
