process.env.NODE_ENV === "development"
  ? require("dotenv").config({ path: `.env.${process.env.NODE_ENV}` })
  : require("dotenv").config();

require("./utils/logger/index.ts").setLogger();
require("./utils/boot/sdkTimeouts.ts").configureFetchTimeout();
const tracingReady =
  require("./agent-system/observability.ts").initializeLangfuse();
require("./utils/boot/quarantineCommunitySkills.ts").quarantineCommunitySkills();
const express = require("express");
const bodyParser = require("body-parser");
const cors = require("cors");
const path = require("path");
const { reqBody } = require("./utils/http/index.ts");
const { systemEndpoints } = require("./endpoints/system/index.ts");
const { workspaceEndpoints } = require("./endpoints/workspaces/index.ts");
const { chatEndpoints } = require("./endpoints/chat.ts");
const { getVectorDbClass } = require("./utils/helpers/index.ts");
const { adminEndpoints } = require("./endpoints/admin/index.ts");
const { inviteEndpoints } = require("./endpoints/invite.ts");
const { utilEndpoints } = require("./endpoints/utils.ts");
const { developerEndpoints } = require("./endpoints/api/index.ts");
const { extensionEndpoints } = require("./endpoints/extensions/index.ts");
const { bootHTTP, bootSSL } = require("./utils/boot/index.ts");
const { workspaceThreadEndpoints } = require("./endpoints/workspaceThreads.ts");
const { documentEndpoints } = require("./endpoints/document.ts");
const { agentRunEndpoints } = require("./endpoints/agentRuns.ts");
const {
  agentSkillWhitelistEndpoints,
} = require("./endpoints/agentSkillWhitelist.ts");
const { agentFileServerEndpoints } = require("./endpoints/agentFileServer.ts");
const { experimentalEndpoints } = require("./endpoints/experimental/index.ts");
const { mcpServersEndpoints } = require("./endpoints/mcpServers.ts");
const { webPushEndpoints } = require("./endpoints/webPush.ts");
const { scheduledJobEndpoints } = require("./endpoints/scheduledJobs.ts");
const {
  workspaceScheduledJobEndpoints,
} = require("./endpoints/workspaceScheduledJobs.ts");
const { memoryEndpoints } = require("./endpoints/memory.ts");
const { publicChatShareEndpoints } = require("./endpoints/publicChatShare.ts");
const { workspaceFileEndpoints } = require("./endpoints/workspaceFiles.ts");
const { predefinedAgentEndpoints } = require("./endpoints/predefinedAgents/index.ts");
const { workspaceSkillEndpoints } = require("./endpoints/agentSkills.ts");
const { agentFeedbackEndpoints } = require("./endpoints/agentFeedback.ts");
const { httpLogger } = require("./middleware/httpLogger.ts");
const { requestDiagnostics } = require("./middleware/requestDiagnostics.ts");
const app = express();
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

if (!!process.env.ENABLE_HTTPS) {
  tracingReady.then(() => bootSSL(app, process.env.SERVER_PORT || 3001));
}

app.use("/api", apiRouter);
const { idaasEndpoints, oauthPolicy } = require("./endpoints/idaas.ts");
apiRouter.use(oauthPolicy);
idaasEndpoints(apiRouter);
systemEndpoints(apiRouter);
require("./endpoints/sidebarPreferences.ts").sidebarPreferenceEndpoints(apiRouter);
require("./endpoints/announcements.ts").announcementEndpoints(apiRouter);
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
require("./endpoints/threeGppCatalog.ts").threeGppCatalogEndpoints(apiRouter);
workspaceSkillEndpoints(apiRouter);
require("./endpoints/personalSkills.ts").personalSkillEndpoints(apiRouter);
agentFeedbackEndpoints(apiRouter);
require("./endpoints/configSync.ts").configSyncEndpoints(apiRouter);
require("./config-sync/index.ts").start();
require("./agent-system/feedbackSync.ts").startAgentFeedbackSync();
require("./agent-system/supervisor.ts")
  .agentRunSupervisor.start()
  .catch((error) =>
    console.error(`Agent run supervisor failed to start: ${error.message}`)
  );

if (process.env.NODE_ENV !== "development") {
  const { MetaGenerator } = require("./utils/boot/MetaGenerator.ts");
  const IndexPage = new MetaGenerator();

  app.use(
    express.static(path.resolve(__dirname, "public"), {
      extensions: ["js"],
      setHeaders: (res, filePath) => {
        // Disable I-framing of entire site UI
        res.removeHeader("X-Powered-By");
        res.setHeader("X-Frame-Options", "DENY");
        if (filePath.endsWith("/index.js") || filePath.endsWith("/index.css")) {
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
        const resBody = await VectorDb[command](body);
        response.status(200).json({ ...resBody });
      } catch (e) {
        // console.error(e)
        console.error(JSON.stringify(e));
        response.status(500).json({ error: e.message });
      }
      return;
    } catch (e) {
      console.error(e.message, e);
      response.sendStatus(500).end();
    }
  });
}

app.all("*", function (_, response) {
  response.sendStatus(404);
});

// In non-https mode we need to boot at the end since the server has not yet
// started and is `.listen`ing.
if (!process.env.ENABLE_HTTPS)
  tracingReady.then(() => bootHTTP(app, process.env.SERVER_PORT || 3001));
