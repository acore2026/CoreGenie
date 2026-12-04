import type { Response } from "express";
import type { AgentSubmission } from "../../agent-system/submission.ts";
import { writeResponseChunk } from "../helpers/chat/responses.ts";
import { Workspace } from "../../models/workspace.ts";
import { PredefinedAgent } from "../../models/predefinedAgent.ts";

import { submitAgentRun } from "../../agent-system/service.ts";
import { AgentSkillWhitelist } from "../../models/agentSkillWhitelist.ts";
import { normalizeAgentAttachments } from "../../agent-system/attachments.ts";

export async function grepAgents({
  uuid,
  response,
  message,
  workspace,
  user = null,
  thread = null,
  attachments = [],
  predefinedAgentId = null,
}: Pick<AgentSubmission, "workspace" | "user" | "thread" | "attachments"> & {
  uuid: string;
  response: Response;
  message: string;
  predefinedAgentId?: string | number | null;
}) {
  let nativeToolingEnabled = false;

  // If the workspace is in automatic mode, check if the workspace supports native tooling
  // to determine if the agent flow should be used or not.
  if (!workspace.pinnedAgentId && workspace?.chatMode === "automatic")
    nativeToolingEnabled = await Workspace.supportsNativeToolCalling(workspace);

  const explicitlyInvoked = message.startsWith("@agent");
  const requestedAgent =
    !workspace.pinnedAgentId && Number(predefinedAgentId) > 0
      ? await PredefinedAgent.get(Number(predefinedAgentId), {
          enabledOnly: true,
        })
      : null;
  const defaultAgentId =
    workspace.pinnedAgentId || requestedAgent
      ? null
      : await PredefinedAgent.defaultId();
  const predefinedAgent =
    requestedAgent ||
    (defaultAgentId
      ? await PredefinedAgent.get(defaultAgentId, { enabledOnly: true })
      : null);
  if (
    workspace.pinnedAgentId ||
    explicitlyInvoked ||
    nativeToolingEnabled ||
    predefinedAgent
  ) {
    const normalizedAttachments = await normalizeAgentAttachments({
      attachments,
      workspace,
    });
    const approvalMode = await AgentSkillWhitelist.getApprovalMode();
    const run = await submitAgentRun({
      prompt: message,
      workspace,
      user,
      thread,
      agentId: workspace.pinnedAgentId
        ? Number(predefinedAgentId) || null
        : predefinedAgent?.id || null,
      mode: workspace.chatMode || "automatic",
      source: "workspace",
      attachments: normalizedAttachments,
      configuration: { approvalMode, maxToolCalls: 2_500 },
    });

    writeResponseChunk(response, {
      id: uuid,
      type: "agentInitWebsocketConnection",
      textResponse: null,
      sources: [],
      close: false,
      error: null,
      websocketUUID: run.id,
    });

    // Close HTTP stream-able chunk response method because we will swap to agents now.
    writeResponseChunk(response, {
      id: uuid,
      type: "statusResponse",
      // This frame only closes the original HTTP stream after the durable run
      // transport has been attached. Live activity.updated events own the
      // visible status line; persisting a placeholder here leaves a stale
      // "running in the background" bubble after the answer is complete.
      textResponse: null,
      sources: [],
      close: true,
      error: null,
      animate: true,
    });
    return true;
  }

  return false;
}
