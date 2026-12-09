import { getAgentProviderConfig } from "../server/agent-provider.js";

export default {
  fetch(): Response {
    const config = getAgentProviderConfig();
    return Response.json({
      status: "ok",
      agentConfigured: config !== null,
      aiProvider: config?.provider ?? null,
    }, {
      headers: {
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  },
};
