import { z } from "zod";
import { typedHandler } from "../utils/http/typedHandler.ts";
import { record } from "../agent-system/message.ts";
import type { RunEvent } from "../agent-system/submission.ts";
import { errorMessage } from "../utils/errors/message.ts";
import type { Router, Request, Response } from "express";
import { AgentRun } from "../models/agentRun.ts";
import { AgentRunEvent } from "../models/agentRunEvent.ts";
import { AgentRunTask } from "../models/agentRunTask.ts";
import { AgentRunEvidence } from "../models/agentRunEvidence.ts";
import { AgentRunCommand } from "../models/agentRunCommand.ts";
import { AgentRunArtifact } from "../models/agentRunArtifact.ts";
import { normalizeExecution } from "../models/agentToolExecution.ts";
import prisma from "../utils/prisma/index.ts";
import { Workspace } from "../models/workspace.ts";
import { WorkspaceThread } from "../models/workspaceThread.ts";
import { User } from "../models/user.ts";
import { userFromSession, multiUserMode } from "../utils/http/index.ts";
import { validatedRequest } from "../utils/middleware/validatedRequest.ts";
import {
  flexUserRoleValid,
  ROLES,
} from "../utils/middleware/multiUserProtected.ts";
import {
  validWorkspaceSlug,
  validWorkspaceAndThreadSlug,
  manageWorkspaceThread,
} from "../utils/middleware/validWorkspace.ts";
import { agentRunEventBus } from "../agent-system/eventBus.ts";
import { agentRunSupervisor } from "../agent-system/supervisor.ts";
import { AgentSkillWhitelist } from "../models/agentSkillWhitelist.ts";
import { submitAgentRun } from "../agent-system/service.ts";
import { agentTraceId } from "../agent-system/observability.ts";
import { isTransientPrismaError } from "../utils/prismaRetry.ts";
import { canCollaborateOnThread } from "../utils/workspaceCollaboration.ts";

const ACTIVE_STATUSES = [
  "queued",
  "running",
  "waiting_for_input",
  "waiting_for_approval",
];

async function authorizedRun(
  request: Request,
  response: Response,
  { requireManage = false } = {}
) {
  const run = await AgentRun.get(request.params.runId);
  if (!run) return null;
  if (response.locals.apiKey) return run;
  if (!multiUserMode(response)) return run;
  const user = await userFromSession(request, response);
  if (!user) return null;
  const workspace = await Workspace.get({ id: run.workspace_id });
  const access = await Workspace.accessForUser(user, workspace);
  if (!access) return null;
  // Default conversations remain personal; named threads are shared with
  // everyone who can view their workspace.
  if (
    !run.thread_id &&
    run.user_id !== user.id &&
    ![ROLES.admin, ROLES.manager].includes(user.role)
  )
    return null;
  if (requireManage) {
    if (access === "public_readonly") return null;
    if (
      run.thread_id &&
      canCollaborateOnThread(user, workspace, {
        id: run.thread_id,
        workspace_id: run.workspace_id,
      })
    )
      return run;
    const ownsThread = run.thread_id
      ? Boolean(
          await WorkspaceThread.get({
            id: run.thread_id,
            workspace_id: run.workspace_id,
            user_id: user.id,
          })
        )
      : false;
    if (
      run.user_id !== user.id &&
      !ownsThread &&
      ![ROLES.admin, ROLES.manager].includes(user.role)
    )
      return null;
  }
  return run;
}

function sanitizeEvaluation(value: unknown) {
  if (!record(value)) return null;
  const bounded = (field: string, maxLength = 128) => {
    const normalized = String(value[field] || "").trim();
    return normalized ? normalized.slice(0, maxLength) : null;
  };
  const evaluation = {
    evaluationId: bounded("evaluationId"),
    suiteId: bounded("suiteId"),
    caseId: bounded("caseId"),
    attempt: Math.min(Math.max(Number(value.attempt) || 1, 1), 1_000),
  };
  return evaluation.evaluationId || evaluation.suiteId || evaluation.caseId
    ? evaluation
    : null;
}

const id = z.coerce.number().int().positive().nullish();
const createRun = typedHandler(
  {
    body: z.object({
      message: z.string().optional(),
      prompt: z.string().optional(),
      agentId: id,
      predefinedAgentId: id,
      mode: z.string().optional(),
      approvalMode: z.enum(["ask", "always_allow"]).optional(),
      attachments: z
        .array(
          z.looseObject({
            mime: z.string().optional(),
            name: z.string().optional(),
            contentString: z.string().optional(),
          })
        )
        .optional(),
      evaluation: z.record(z.string(), z.unknown()).nullish(),
      maxToolCalls: z.coerce.number().optional(),
      maxRuntimeMs: z.coerce.number().optional(),
      maxModelCallsPerTask: z.coerce.number().optional(),
    }),
  },
  async ({ raw: request, body }, response) => {
    const prompt = String(body?.message || body?.prompt || "").trim();
    if (!prompt)
      return response.status(400).json({ error: "Message is required." });
    const developerApi = Boolean(response.locals.apiKey);
    const user = developerApi ? null : await userFromSession(request, response);
    const workspace = response.locals.workspace;
    const thread = response.locals.thread || null;
    const evaluation = sanitizeEvaluation(body?.evaluation);
    const approvalMode = developerApi
      ? "always_allow"
      : body?.approvalMode || (await AgentSkillWhitelist.getApprovalMode());
    if (
      !developerApi &&
      multiUserMode(response) &&
      !(await User.canSendChat(user))
    )
      return response.status(429).json({ error: "Daily chat quota reached." });

    try {
      const run = await submitAgentRun({
        workspace,
        thread,
        user,
        agentId: body?.predefinedAgentId || body?.agentId || null,
        source: evaluation ? "evaluation" : developerApi ? "api" : "workspace",
        mode: body?.mode || workspace.chatMode || "automatic",
        prompt,
        attachments: Array.isArray(body?.attachments) ? body.attachments : [],
        configuration: {
          approvalMode,
          maxToolCalls: Math.min(Number(body?.maxToolCalls) || 10_000, 10_000),
          ...(body?.maxRuntimeMs
            ? { maxRuntimeMs: Number(body.maxRuntimeMs) }
            : {}),
          ...(body?.maxModelCallsPerTask
            ? { maxModelCallsPerTask: Number(body.maxModelCallsPerTask) }
            : {}),
          ...(evaluation ? { evaluation } : {}),
        },
      });
      return response.status(202).json({ run });
    } catch (error) {
      if (record(error) && error.code === "WORKSPACE_AGENT_LOCKED")
        return response.status(409).json({ error: errorMessage(error) });
      if (record(error) && error.code === "AGENT_RUN_ACTIVE")
        return response
          .status(409)
          .json({ error: errorMessage(error), run: error.run });
      throw error;
    }
  }
);

function sendSSE(response: Response, event: RunEvent) {
  response.write(`id: ${event.id}\n`);
  response.write(`event: ${event.type}\n`);
  response.write(`data: ${JSON.stringify(event)}\n\n`);
}

async function streamEvents(request: Request, response: Response) {
  const run = await authorizedRun(request, response);
  if (!run) return response.status(404).json({ error: "Agent run not found." });

  response.setHeader("Cache-Control", "no-cache, no-transform");
  response.setHeader("Content-Type", "text/event-stream");
  response.setHeader("Connection", "keep-alive");
  response.setHeader("X-Accel-Buffering", "no");
  response.flushHeaders();

  let cursor = Number(
    request.headers["last-event-id"] || request.query.after || 0
  );
  const pending: RunEvent[] = [];
  let replaying = true;
  const unsubscribe = agentRunEventBus.subscribe(run.id, (event) => {
    if (event.id <= cursor) return;
    if (replaying) pending.push(event);
    else {
      sendSSE(response, event);
      cursor = event.id;
      if (
        record(event.payload) &&
        typeof event.payload.status === "string" &&
        AgentRun.isTerminal(event.payload.status)
      )
        cleanup();
    }
  });
  const heartbeat = setInterval(
    () => response.write(": heartbeat\n\n"),
    15_000
  );
  const cleanup = () => {
    clearInterval(heartbeat);
    unsubscribe();
    if (!response.writableEnded) response.end();
  };
  request.on("close", cleanup);

  for (const event of await AgentRunEvent.after(run.id, cursor)) {
    sendSSE(response, event);
    cursor = event.id;
  }
  replaying = false;
  for (const event of pending) {
    if (event.id <= cursor) continue;
    sendSSE(response, event);
    cursor = event.id;
  }
  const current = await AgentRun.get(run.id);
  if (!current || AgentRun.isTerminal(current.status)) cleanup();
}

async function activeRun(request: Request, response: Response) {
  const user = await userFromSession(request, response);
  const workspace = response.locals.workspace;
  const thread = response.locals.thread || null;
  const run = await AgentRun.activeForConversation({
    workspaceId: workspace.id,
    threadId: thread?.id || null,
    userId: user?.id || null,
  });
  return response.status(200).json({
    run,
    invocation: run ? { uuid: run.id, prompt: run.prompt, active: true } : null,
  });
}

async function snapshotRun(request: Request, response: Response) {
  const run = await authorizedRun(request, response);
  if (!run) return response.status(404).json({ error: "Agent run not found." });
  const railView = request.query.view === "rail";
  const fullEvents =
    !railView && response.locals.apiKey && request.query.events === "full";
  const [tasks, evidence, toolExecutions, events, artifacts, traceId] =
    await Promise.all([
      AgentRunTask.list(run.id),
      AgentRunEvidence.list(run.id),
      prisma.agent_tool_executions
        .findMany({
          where: { run_id: run.id },
          orderBy: { createdAt: "asc" },
          ...(railView
            ? {
                select: {
                  id: true,
                  run_id: true,
                  call_id: true,
                  parent_id: true,
                  task_id: true,
                  tool_id: true,
                  agent_id: true,
                  status: true,
                  operation_key: true,
                  attempt: true,
                  error: true,
                  outcome_code: true,
                  retryable: true,
                  result_summary: true,
                  startedAt: true,
                  completedAt: true,
                  createdAt: true,
                  lastUpdatedAt: true,
                },
              }
            : {}),
        })
        .then((rows) => (railView ? rows : rows.map(normalizeExecution))),
      fullEvents
        ? AgentRunEvent.after(run.id, 0, 50_000)
        : AgentRunEvent.traceSnapshot(run.id),
      AgentRunArtifact.forRun(run.id),
      agentTraceId(run.id),
    ]);
  return response.status(200).json({
    run,
    tasks,
    evidence,
    toolExecutions,
    events,
    artifacts,
    traceId,
    cursor: await AgentRunEvent.latestSequence(run.id),
  });
}

const commandSchema = z.looseObject({
  type: z.string(),
  commandId: z.string().optional(),
  taskId: z.string().optional(),
  requestId: z.string().optional(),
  approved: z.boolean().optional(),
  skipped: z.boolean().optional(),
  answers: z.array(z.unknown()).optional(),
});
async function handleCommandRun(
  request: Request,
  response: Response,
  command: z.infer<typeof commandSchema>
) {
  const run = await authorizedRun(request, response, {
    requireManage: true,
  });
  if (!run) return response.status(404).json({ error: "Agent run not found." });

  const commandType = command?.type === "cancel" ? "run.cancel" : command?.type;
  const persistedCommand = await AgentRunCommand.create({
    id: command?.commandId,
    runId: run.id,
    taskId: command?.taskId,
    type: commandType || "unknown",
    payload: command,
  });
  if (!persistedCommand) throw new Error("Failed to persist Agent command.");
  if (persistedCommand.status === "completed")
    return response.status(202).json({
      success: true,
      commandId: persistedCommand.id,
      duplicate: true,
    });
  if (commandType === "run.cancel") {
    const success = await agentRunSupervisor.cancel(run.id);
    await AgentRunCommand.complete(persistedCommand.id, { success });
    return response
      .status(success ? 202 : 409)
      .json({ success, commandId: persistedCommand.id });
  }
  if (
    ["toolApprovalResponse", "approval.respond"].includes(commandType) &&
    run.status === "waiting_for_approval"
  ) {
    const events = await AgentRunEvent.after(run.id, 0, 10_000);
    const approval = events
      .filter((event) => event.type === "approval.requested")
      .at(-1);
    const requests = record(approval?.payload)
      ? approval.payload.actionRequests
      : null;
    const actionCount = Array.isArray(requests)
      ? Math.max(requests.length, 1)
      : 1;
    const resumed = await AgentRun.update(
      run.id,
      {
        status: "queued",
        configuration: {
          ...run.configuration,
          recover: false,
          resume: {
            decisions: Array.from({ length: actionCount }, () =>
              command.approved
                ? { type: "approve" }
                : { type: "reject", message: "Rejected by user." }
            ),
          },
        },
      },
      { onlyActive: true }
    );
    if (!resumed) {
      await AgentRunCommand.complete(persistedCommand.id, { success: false });
      return response.status(409).json({ success: false });
    }
    await AgentRunEvent.append(run.id, "approval.resolved", {
      requestId: command.requestId,
      approved: Boolean(command.approved),
    });
    await AgentRunCommand.complete(persistedCommand.id, { success: true });
    setImmediate(() => agentRunSupervisor.enqueue(run.id));
    return response.status(202).json({ success: true });
  }
  if (
    ["clarificationResponse", "input.respond"].includes(commandType) &&
    run.status === "waiting_for_input"
  ) {
    const resumed = await AgentRun.update(
      run.id,
      {
        status: "queued",
        configuration: {
          ...run.configuration,
          recover: false,
          resume: {
            skipped: Boolean(command.skipped),
            answers: command.answers || [],
          },
        },
      },
      { onlyActive: true }
    );
    if (!resumed) {
      await AgentRunCommand.complete(persistedCommand.id, { success: false });
      return response.status(409).json({ success: false });
    }
    await AgentRunEvent.append(run.id, "input.resolved", {
      requestId: command.requestId,
      skipped: Boolean(command.skipped),
      answers: command.answers || [],
    });
    await AgentRunCommand.complete(persistedCommand.id, { success: true });
    setImmediate(() => agentRunSupervisor.enqueue(run.id));
    return response.status(202).json({ success: true });
  }
  if (["task.cancel", "task.skip"].includes(commandType)) {
    const task = command.taskId ? await AgentRunTask.get(command.taskId) : null;
    if (!task || task.run_id !== run.id)
      return response.status(404).json({ error: "Agent task not found." });
    if (["completed", "failed", "cancelled", "skipped"].includes(task.status))
      return response.status(409).json({ error: "Agent task is terminal." });
    const status = commandType === "task.skip" ? "skipped" : "cancelled";
    await AgentRunTask.update(task.id, {
      status,
      error: status === "cancelled" ? "Cancelled by user." : null,
      resultSummary:
        status === "cancelled" ? "Cancelled by user." : "Skipped by user.",
      completedAt: new Date(),
    });
    await AgentRunEvent.append(run.id, `task.${status}`, {
      taskId: task.id,
      reason:
        status === "cancelled" ? "Cancelled by user." : "Skipped by user.",
    });
    await AgentRunCommand.complete(persistedCommand.id, { success: true });
    return response.status(202).json({
      success: true,
      commandId: persistedCommand.id,
    });
  }
  return response
    .status(409)
    .json({ error: "This run is not waiting for that command." });
}

const commandRun = typedHandler(
  { body: commandSchema },
  async ({ raw: request, body }, response) => {
    try {
      return await handleCommandRun(request, response, body);
    } catch (error) {
      console.error(`[AgentRunCommand] ${errorMessage(error)}`);
      if (response.headersSent) return;
      return response.status(isTransientPrismaError(error) ? 503 : 500).json({
        error: isTransientPrismaError(error)
          ? "Agent command storage is busy. Please retry."
          : "Agent command failed.",
      });
    }
  }
);

function agentRunEndpoints(app: Router) {
  if (!app) return;
  app.post(
    "/workspace/:slug/agent-runs",
    [validatedRequest, flexUserRoleValid([ROLES.all]), validWorkspaceSlug],
    createRun
  );
  app.post(
    "/workspace/:slug/thread/:threadSlug/agent-runs",
    [
      validatedRequest,
      flexUserRoleValid([ROLES.all]),
      validWorkspaceAndThreadSlug,
      manageWorkspaceThread,
    ],
    createRun
  );
  app.get("/agent-runs/:runId/events", [validatedRequest], streamEvents);
  app.get("/agent-runs/:runId/snapshot", [validatedRequest], snapshotRun);
  app.post("/agent-runs/:runId/commands", [validatedRequest], commandRun);
  app.get(
    "/workspace/:slug/agent-runs/active",
    [validatedRequest, flexUserRoleValid([ROLES.all]), validWorkspaceSlug],
    activeRun
  );
  app.get(
    "/workspace/:slug/thread/:threadSlug/agent-runs/active",
    [
      validatedRequest,
      flexUserRoleValid([ROLES.all]),
      validWorkspaceAndThreadSlug,
    ],
    activeRun
  );
}

export {
  agentRunEndpoints,
  ACTIVE_STATUSES,
  authorizedRun,
  commandRun,
  createRun,
  sanitizeEvaluation,
  snapshotRun,
  streamEvents,
};
