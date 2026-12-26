import dotenv from "dotenv";

async function startServer() {
  dotenv.config(
    process.env.NODE_ENV === "development" ? { path: ".env.development" } : {}
  );
  const { setLogger } = await import("./utils/logger/index.ts");
  setLogger();
  const { configureFetchTimeout } = await import("./utils/boot/sdkTimeouts.ts");
  configureFetchTimeout();
  const { initializeLangfuse } =
    await import("./agent-system/observability.ts");
  const tracingReady = initializeLangfuse();
  const { quarantineCommunitySkills } =
    await import("./utils/boot/quarantineCommunitySkills.ts");
  quarantineCommunitySkills();

  const { createApp } = await import("./app.ts");
  const app = createApp();
  const { start: startConfigSync } = await import("./config-sync/index.ts");
  const { startAgentFeedbackSync } =
    await import("./agent-system/feedbackSync.ts");
  const { agentRunSupervisor } = await import("./agent-system/supervisor.ts");
  const { sweepMarket } = await import("./services/toolApps/index.ts");
  const collectTools = () =>
    void sweepMarket().catch((error) =>
      console.warn("Tool build cleanup:", error)
    );
  collectTools();
  const { maintainApps } = await import("./services/apps/data.ts");
  const backupApps = () => void maintainApps().catch(console.error);
  backupApps();
  setInterval(backupApps, 3600_000).unref();
  setInterval(collectTools, 6 * 60 * 60 * 1000).unref();
  startConfigSync();
  const { startInsightsSync } = await import("./services/insights/store.ts");
  startInsightsSync();
  startAgentFeedbackSync();
  void agentRunSupervisor
    .start()
    .catch((error) =>
      console.error("Agent run supervisor failed to start:", error)
    );
  const { bootSSL, bootHTTP } = await import("./utils/boot/index.ts");
  await tracingReady;
  const listen = process.env.ENABLE_HTTPS ? bootSSL : bootHTTP;
  listen(app, process.env.SERVER_PORT || 3001);
}

void startServer().catch((error) => {
  console.error("Server startup failed:", error);
  process.exitCode = 1;
});
