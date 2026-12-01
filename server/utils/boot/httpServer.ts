import type { Server } from "node:http";
const KEEP_ALIVE_TIMEOUT_MS = 65_000;
const HEADERS_TIMEOUT_MS = 70_000;

function configureHTTPServer<
  T extends Pick<Server, "keepAliveTimeout" | "headersTimeout">,
>(server: T) {
  if (!server) throw new Error("No HTTP server defined - crashing!");

  server.keepAliveTimeout = KEEP_ALIVE_TIMEOUT_MS;
  server.headersTimeout = HEADERS_TIMEOUT_MS;
  return server;
}

export { KEEP_ALIVE_TIMEOUT_MS, HEADERS_TIMEOUT_MS, configureHTTPServer };
