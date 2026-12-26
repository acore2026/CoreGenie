import { appsEndpoints } from "./endpoints/apps.ts";
import { mountRuntime } from "./services/apps/runtime.ts";
import { serverRoot } from "./utils/paths.mts";
import { errorMessage } from "./utils/errors/message.ts";
import { sidebarPreferenceEndpoints } from "./endpoints/sidebarPreferences.ts";
import { announcementEndpoints } from "./endpoints/announcements.ts";
import { insightEndpoints } from "./endpoints/insights.ts";
import { threeGppCatalogEndpoints } from "./endpoints/threeGppCatalog.ts";
import { personalSkillEndpoints } from "./endpoints/personalSkills.ts";
import { configSyncEndpoints } from "./endpoints/configSync.ts";
import { toolAppEndpoints } from "./endpoints/toolApps.ts";
import express from "express";
import bodyParser from "body-parser";
import cors from "cors";
import path from "path";
import { reqBody } from "./utils/http/index.ts";
import { systemEndpoints } from "./endpoints/system/index.ts";
import { workspaceEndpoints } from "./endpoints/workspaces/index.ts";
import { chatEndpoints } from "./endpoints/chat.ts";
import { getVectorDbClass } from "./utils/helpers/index.ts";
import { adminEndpoints } from "./endpoints/admin/index.ts";
import { inviteEndpoints } from "./endpoints/invite.ts";
import { utilEndpoints } from "./endpoints/utils.ts";
import { developerEndpoints } from "./endpoints/api/index.ts";
import { extensionEndpoints } from "./endpoints/extensions/index.ts";
import { workspaceThreadEndpoints } from "./endpoints/workspaceThreads.ts";
import { documentEndpoints } from "./endpoints/document.ts";
import { agentRunEndpoints } from "./endpoints/agentRuns.ts";
import { agentSkillWhitelistEndpoints } from "./endpoints/agentSkillWhitelist.ts";
import { agentFileServerEndpoints } from "./endpoints/agentFileServer.ts";
import { experimentalEndpoints } from "./endpoints/experimental/index.ts";
import { mcpServersEndpoints } from "./endpoints/mcpServers.ts";
import { webPushEndpoints } from "./endpoints/webPush.ts";
import { scheduledJobEndpoints } from "./endpoints/scheduledJobs.ts";
import { workspaceScheduledJobEndpoints } from "./endpoints/workspaceScheduledJobs.ts";
import { memoryEndpoints } from "./endpoints/memory.ts";
import { publicChatShareEndpoints } from "./endpoints/publicChatShare.ts";
import { workspaceFileEndpoints } from "./endpoints/workspaceFiles.ts";
import { predefinedAgentEndpoints } from "./endpoints/predefinedAgents/index.ts";
import { workspaceSkillEndpoints } from "./endpoints/agentSkills.ts";
import { agentFeedbackEndpoints } from "./endpoints/agentFeedback.ts";
import { httpLogger } from "./middleware/httpLogger.ts";
import { requestDiagnostics } from "./middleware/requestDiagnostics.ts";
import { idaasEndpoints, oauthPolicy } from "./endpoints/idaas.ts";
import { MetaGenerator } from "./utils/boot/MetaGenerator.ts";

export function createApp() {
  const app = express();
  mountRuntime(app);
  const apiRouter = express.Router();
  const FILE_LIMIT = "3GB";

  app.use("/api", requestDiagnostics());

  // Only log HTTP requests in development mode and if the ENABLE_HTTP_LOGGER environment variable is set to true
  if (
    process.env.NODE_ENV === "development" &&
    !!process.env.ENABLE_HTTP_LOGGER
  ) {
    app.use(
      httpLogger({
        enableTimestamps: !!process.env.ENABLE_HTTP_LOGGER_TIMESTAMPS,
      })
    );
  }
  app.use(
    cors({
      origin: true,
      exposedHeaders: ["X-Request-ID", "Server-Timing"],
    })
  );
  app.use(bodyParser.text({ limit: FILE_LIMIT }));
  app.use(bodyParser.json({ limit: FILE_LIMIT }));
  app.use(
    bodyParser.urlencoded({
      limit: FILE_LIMIT,
      extended: true,
    })
  );

  app.use("/api", apiRouter);

  apiRouter.use(oauthPolicy);
  idaasEndpoints(apiRouter);
  systemEndpoints(apiRouter);
  sidebarPreferenceEndpoints(apiRouter);
  announcementEndpoints(apiRouter);
  insightEndpoints(apiRouter);
  extensionEndpoints(apiRouter);
  workspaceEndpoints(apiRouter);
  workspaceThreadEndpoints(apiRouter);
  chatEndpoints(apiRouter);
  adminEndpoints(apiRouter);
  inviteEndpoints(apiRouter);
  utilEndpoints(apiRouter);
  documentEndpoints(apiRouter);
  agentRunEndpoints(apiRouter);
  agentSkillWhitelistEndpoints(apiRouter);
  agentFileServerEndpoints(apiRouter);
  experimentalEndpoints(apiRouter);
  developerEndpoints(app, apiRouter);
  mcpServersEndpoints(apiRouter);
  webPushEndpoints(apiRouter);
  scheduledJobEndpoints(apiRouter);
  workspaceScheduledJobEndpoints(apiRouter);
  memoryEndpoints(apiRouter);
  publicChatShareEndpoints(apiRouter);
  workspaceFileEndpoints(apiRouter);
  predefinedAgentEndpoints(apiRouter);
  threeGppCatalogEndpoints(apiRouter);
  workspaceSkillEndpoints(apiRouter);
  personalSkillEndpoints(apiRouter);
  agentFeedbackEndpoints(apiRouter);
  configSyncEndpoints(apiRouter);
  toolAppEndpoints(apiRouter);
  appsEndpoints(apiRouter);

  if (process.env.NODE_ENV !== "development") {
    const IndexPage = new MetaGenerator();

    app.use(
      express.static(path.join(serverRoot, "public"), {
        extensions: ["js"],
        setHeaders: (res, filePath) => {
          // Disable I-framing of entire site UI
          res.removeHeader("X-Powered-By");
          res.setHeader("X-Frame-Options", "DENY");
          if (
            filePath.endsWith("/index.js") ||
            filePath.endsWith("/index.css")
          ) {
            res.setHeader("Cache-Control", "no-cache, must-revalidate");
          }
        },
      })
    );

    app.use("/assets", function (request, response) {
      response.setHeader("Cache-Control", "no-store");
      if (request.path.endsWith(".js")) {
        response.type("application/javascript").status(200).send(`
const recoveryKey = "coregenie_chunk_recovery";
const recoveryWindow = 60000;
let shouldReload = false;
try {
  const previous = JSON.parse(sessionStorage.getItem(recoveryKey) || "null");
  const now = Date.now();
  shouldReload = !previous || previous.href !== location.href || now - previous.attemptedAt >= recoveryWindow;
  if (shouldReload) {
    sessionStorage.setItem(recoveryKey, JSON.stringify({ href: location.href, attemptedAt: now }));
  }
} catch {}
if (shouldReload) location.reload();
export default function StaleAssetRecovery() { return null; }
`);
        return;
      }
      response.status(404).end();
    });

    app.get("/robots.txt", function (_, response) {
      response.type("text/plain");
      response.send("User-agent: *\nDisallow: /").end();
    });

    app.get("/manifest.json", async function (_, response) {
      IndexPage.generateManifest(response);
      return;
    });

    // Unmatched API requests must not fall through to the HTML app shell.
    app.use("/api", (_request, response) => response.sendStatus(404));
    app.use("/", function (_, response) {
      IndexPage.generate(response);
      return;
    });
  } else {
    // Debug route for development connections to vectorDBs
    apiRouter.post("/v/:command", async (request, response) => {
      try {
        const VectorDb = getVectorDbClass();
        const { command } = request.params;
        if (!Object.getOwnPropertyNames(VectorDb).includes(command)) {
          response.status(500).json({
            message: "invalid interface command",
            commands: Object.getOwnPropertyNames(VectorDb),
          });
          return;
        }

        try {
          const body = reqBody(request);
          const method: unknown = Reflect.get(VectorDb, command);
          if (typeof method !== "function")
            return response
              .status(400)
              .json({ message: "Invalid interface command" });
          const resBody = await method.call(VectorDb, body);
          response.status(200).json({ ...resBody });
        } catch (e) {
          // console.error(e)
          console.error(JSON.stringify(e));
          response.status(500).json({ error: errorMessage(e) });
        }
        return;
      } catch (e) {
        console.error(errorMessage(e), e);
        response.sendStatus(500).end();
      }
    });
  }

  app.all("*", function (_, response) {
    response.sendStatus(404);
  });

  return app;
}
