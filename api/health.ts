import type { IncomingMessage, ServerResponse } from "node:http";
import { handleHealthRequest } from "../server/http.js";

export default function handler(request: IncomingMessage, response: ServerResponse): void {
  if (request.method !== "GET") {
    response.statusCode = 405;
    response.setHeader("Allow", "GET");
    response.setHeader("Content-Type", "application/json; charset=utf-8");
    response.end(JSON.stringify({ error: "Method not allowed." }));
    return;
  }
  handleHealthRequest(response);
}
