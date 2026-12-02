import type { IncomingMessage, ServerResponse } from "node:http";
import { handleAgentReflectionEndpoint } from "../../server/http.js";

export default async function handler(request: IncomingMessage, response: ServerResponse): Promise<void> {
  await handleAgentReflectionEndpoint(request, response);
}
