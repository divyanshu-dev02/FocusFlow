import { getAgentProviderConfig } from "../server/agent-provider.js";

export default {
  fetch(): Response {
    return Response.json({
      status: "ok",
      agentConfigured: getAgentProviderConfig() !== null,
    }, {
      headers: {
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  },
};
