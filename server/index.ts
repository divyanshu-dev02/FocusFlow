import "dotenv/config";
import { createAppServer } from "./http.js";

const port = Number(process.env.PORT ?? 8787);
const host = process.env.HOST ?? "127.0.0.1";

if (!Number.isInteger(port) || port < 1 || port > 65_535) {
  throw new Error("PORT must be a valid TCP port.");
}

createAppServer().listen(port, host, () => {
  console.info(`FocusFlow server listening on ${host}:${port}`);
});
