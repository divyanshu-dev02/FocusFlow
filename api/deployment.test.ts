import { afterEach, describe, expect, it, vi } from "vitest";
import agent from "./agent/reflection.js";
import health from "./health.js";

const reflection = {
  reflection: "A calm lead-in could help.",
  suggestions: [{ title: "Preview the transition", detail: "Show one simple cue before changing activities." }],
  educatorQuestion: "What cue does the learner already recognize?",
};

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("Vercel API functions", () => {
  it("reports AI configuration without exposing credentials", async () => {
    vi.stubEnv("AI_PROVIDER", "groq");
    vi.stubEnv("GROQ_API_KEY", "vercel-test-secret");
    const response = await health.fetch();
    expect(await response.json()).toEqual({ status: "ok", agentConfigured: true, aiProvider: "groq" });
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it("validates consent and returns the Groq response shape", async () => {
    vi.stubEnv("AI_PROVIDER", "groq");
    vi.stubEnv("GROQ_API_KEY", "vercel-test-secret");
    vi.stubEnv("GROQ_MODEL", "openai/gpt-oss-20b");
    const fetcher = vi.fn<typeof fetch>(async (url, init) => {
      expect(url).toBe("https://api.groq.com/openai/v1/chat/completions");
      expect(new Headers(init?.headers).get("authorization")).toBe("Bearer vercel-test-secret");
      return new Response(
        JSON.stringify({ choices: [{ message: { content: JSON.stringify(reflection) } }] }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });
    vi.stubGlobal("fetch", fetcher);

    const unconsented = await agent.fetch(
      new Request("https://focusflow.example/api/agent/reflection", {
        method: "POST",
        headers: {
          Origin: "https://focusflow.example",
          "Content-Type": "application/json",
          "x-forwarded-for": "192.0.2.1",
        },
        body: JSON.stringify({ context: "Help with transitions", consent: false }),
      }),
    );
    expect(unconsented.status).toBe(400);

    const accepted = await agent.fetch(
      new Request("https://focusflow.example/api/agent/reflection", {
        method: "POST",
        headers: {
          Origin: "https://focusflow.example",
          "Content-Type": "application/json",
          "x-forwarded-for": "192.0.2.2",
        },
        body: JSON.stringify({ context: "Help with transitions", consent: true }),
      }),
    );
    expect(accepted.status).toBe(200);
    expect(await accepted.json()).toEqual(reflection);
    expect(fetcher).toHaveBeenCalledOnce();
  });
});
