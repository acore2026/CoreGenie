import type { Express } from "express";
import https from "node:https";
import fs from "node:fs";
import { errorMessage } from "../errors/message.ts";
import { BackgroundService } from "../BackgroundWorkers/index.js";
import { EncryptionManager } from "../EncryptionManager/index.ts";
import { CommunicationKey } from "../comKey/index.ts";
import { markOnboarded } from "./markOnboarded.ts";
import notifications from "../PushNotifications/index.js";
import { configureHTTPServer } from "./httpServer.ts";
import http from "node:http";

async function initCollectorStorage() {
  try {
    const { wipeCollectorStorage } = await import("@coregenie/collector");
    await wipeCollectorStorage();
  } catch (e) {
    console.warn(
      `[Collector] Failed to wipe hotdir on boot: ${errorMessage(e)}`
    );
  }
}

function listen(
  server: http.Server | https.Server,
  port: number | string,
  protocol: "HTTP" | "HTTPS"
) {
  server.listen(port, async () => {
    await markOnboarded();
    new CommunicationKey(true);
    new EncryptionManager();
    new BackgroundService().boot();
    await initCollectorStorage();
    await notifications.PushNotifications.setupPushNotificationService();
    console.log(`Primary server in ${protocol} mode listening on port ${port}`);
  });
}

function bootSSL(app: Express, port: number | string = 3001) {
  try {
    console.log(
      `\x1b[33m[SSL BOOT ENABLED]\x1b[0m Loading the certificate and key for HTTPS mode...`
    );
    if (!process.env.HTTPS_KEY_PATH || !process.env.HTTPS_CERT_PATH)
      throw new Error("HTTPS_KEY_PATH and HTTPS_CERT_PATH are required");
    const privateKey = fs.readFileSync(process.env.HTTPS_KEY_PATH);
    const certificate = fs.readFileSync(process.env.HTTPS_CERT_PATH);
    const credentials = { key: privateKey, cert: certificate };
    const server = configureHTTPServer(https.createServer(credentials, app));

    listen(server, port, "HTTPS");

    return { app, server };
  } catch (e) {
    console.error(
      `\x1b[31m[SSL BOOT FAILED]\x1b[0m ${errorMessage(e)} - falling back to HTTP boot.`,
      {
        ENABLE_HTTPS: process.env.ENABLE_HTTPS,
        HTTPS_KEY_PATH: process.env.HTTPS_KEY_PATH,
        HTTPS_CERT_PATH: process.env.HTTPS_CERT_PATH,
        stacktrace: e instanceof Error ? e.stack : undefined,
      }
    );
    return bootHTTP(app, port);
  }
}

function bootHTTP(app: Express, port: number | string = 3001) {
  if (!app) throw new Error('No "app" defined - crashing!');

  const server = configureHTTPServer(http.createServer(app));
  listen(server, port, "HTTP");

  return { app, server };
}

export { bootHTTP, bootSSL };
