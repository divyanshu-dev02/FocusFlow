import type { IncomingMessage, ServerResponse } from "node:http";
import { handleAccountEndpoint } from "../server/http.js";

export default async function handler(request: IncomingMessage, response: ServerResponse): Promise<void> {
  await handleAccountEndpoint(request, response);
}
