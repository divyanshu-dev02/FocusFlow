import {
  createChatCompletionsRequest,
  createResponsesRequest,
  extractAgentReflection,
  extractChatCompletionReflection,
  type AgentReflection,
} from "./agent.js";

export type Environment = Record<string, string | undefined>;

export interface AgentProviderConfig {
  provider: "groq" | "openai";
  apiKey: string;
  model: string;
}

export type AgentProviderResult =
  | { ok: true; reflection: AgentReflection }
  | { ok: false; status: 502 | 504; error: string };

export function getAgentProviderConfig(env: Environment = process.env): AgentProviderConfig | null {
  const provider = env.AI_PROVIDER?.trim().toLowerCase() || "openai";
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

export async function requestAgentReflection(
  context: string,
  config: AgentProviderConfig,
  fetcher: typeof fetch = fetch,
): Promise<AgentProviderResult> {
  const isGroq = config.provider === "groq";
  try {
    const response = await fetcher(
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
            ? createChatCompletionsRequest(context, config.model)
            : createResponsesRequest(context, config.model),
        ),
        signal: AbortSignal.timeout(25_000),
      },
    );
    if (!response.ok) {
      return { ok: false, status: 502, error: "The AI provider could not complete this request." };
    }

    const body: unknown = await response.json();
    const reflection = isGroq
      ? extractChatCompletionReflection(body)
      : extractAgentReflection(body);
    if (!reflection) {
      return {
        ok: false,
        status: 502,
        error: "The AI provider returned an unusable response. Please try again.",
      };
    }
    return { ok: true, reflection };
  } catch (error) {
    const timedOut = error instanceof DOMException && error.name === "TimeoutError";
    return {
      ok: false,
      status: timedOut ? 504 : 502,
      error: timedOut
        ? "The AI request timed out. Please try again."
        : "The AI service is temporarily unavailable.",
    };
  }
}
