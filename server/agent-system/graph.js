const {
  createAgent,
  modelCallLimitMiddleware,
  humanInTheLoopMiddleware,
} = require("langchain");
const { createChatModel, selectedProvider } = require("../resources/models.ts");
const { composeAgentPrompt } = require("../resources/prompts.ts");
const { agentListForPrompt } = require("../resources/agents.ts");
const { toolsForAgent, visibleToolDescriptorsForAgent } = require("../tools");
const { AgentToolContext } = require("../tools/context.ts");
const { getCheckpointer } = require("./checkpointer.ts");
const { AgentSkillWhitelist } = require("../models/agentSkillWhitelist.ts");
const { reasoningOnlyFallbackMiddleware } = require("./modelMiddleware.ts");
const { skillCatalogPrompt } = require("../agent-skills/registry.ts");
const { executionLimitsDisabled } = require("./executionLimits.ts");

async function buildAgentGraph({
  run,
  workspace,
  user,
  agent,
  emit,
  signal,
  budget = null,
  depth = 0,
  maxLocalToolCalls = null,
  systemPromptOverride = null,
  checkpointerOverride = null,
  excludeToolIds = [],
  disableTools = false,
  taskId = null,
  taskTitle = null,
  maxConsecutiveNoProgress = 5,
  onNoProgress = null,
  includeSkillCatalog = true,
  activatedSkillScope = null,
}) {
  const effectiveExcludedToolIds = [
    ...new Set([
      ...excludeToolIds,
      ...(Array.isArray(run.configuration?.excludeToolIds)
        ? run.configuration.excludeToolIds
        : []),
    ]),
  ];
  const configuredAgent = Array.isArray(run.configuration?.toolOverrides)
    ? { ...agent, tools: run.configuration.toolOverrides }
    : agent;
  const allowActions =
    !["query", "chat"].includes(run.mode) && run.source !== "embed";
  const availableAgents = allowActions
    ? await agentListForPrompt(agent?.id)
    : [];
  const strictSelection = Array.isArray(run.configuration?.toolOverrides);
  const visibleToolIds = new Set(
    (disableTools
      ? []
      : visibleToolDescriptorsForAgent(configuredAgent, {
          allowActions,
          excludeToolIds: effectiveExcludedToolIds,
          strictSelection,
        })
    ).map((descriptor) => descriptor.id)
  );
  const context = new AgentToolContext({
    run,
    workspace,
    user,
    agent: configuredAgent,
    emit,
    signal,
    approvalMode: run.configuration?.approvalMode || "always_allow",
    budget,
    depth,
    maxLocalToolCalls,
    taskId,
    taskTitle,
    visibleToolIds,
    maxConsecutiveNoProgress,
    onNoProgress,
    activatedSkillScope,
  });
  const tools = disableTools
    ? []
    : await toolsForAgent(configuredAgent, context, {
        allowActions,
        availableAgents,
        excludeToolIds: effectiveExcludedToolIds,
        strictSelection,
      });
  // Progress tracking belongs to the top-level ReAct conversation, not delegated workers.
  // Keep this runtime-local (like call_agent), outside the shared registry so
  // orchestrated planners and workers never receive a second planning surface.
  if (
    !disableTools &&
    run.runtimeKey === "default-react" &&
    !taskId &&
    depth === 0 &&
    !effectiveExcludedToolIds.includes("plan.update")
  ) {
    const { updatePlan } = require("../tools/plan.ts");
    tools.push(
      require("../tools/descriptor.ts").toLangChainTool(updatePlan, context)
    );
    visibleToolIds.add(updatePlan.id);
  }
  const systemPrompt = systemPromptOverride
    ? [
        systemPromptOverride,
        includeSkillCatalog
          ? await skillCatalogPrompt(configuredAgent, workspace, null, {
              visibleToolIds,
              userId: user?.id ?? run?.user_id,
              enforceAllowedTools:
                run?.configuration?.enforceSkillToolRestrictions === true ||
                run?.policySnapshot?.enforceSkillToolRestrictions === true,
            })
          : null,
      ]
        .filter(Boolean)
        .join("\n\n")
    : await composeAgentPrompt({
        agent: configuredAgent,
        user,
        workspace,
        runtimePrompt: run.configuration?.systemPrompt || null,
        visibleToolIds,
        enforceSkillToolRestrictions:
          run?.configuration?.enforceSkillToolRestrictions === true ||
          run?.policySnapshot?.enforceSkillToolRestrictions === true,
      });
  const modelOptions = {
    workspace,
    model: run.configuration?.model || null,
    temperature: run.configuration?.temperature,
    thinking: run.configuration?.thinking !== false,
  };
  const model = createChatModel(modelOptions);
  const middleware = [];
  if (
    run.runtimeKey === "default-react" &&
    run.configuration?.contextCompactionEnabled === true
  ) {
    const {
      contextCompactionMiddleware,
      SUMMARY_TOKENS,
    } = require("./contextCompaction");
    middleware.push(
      contextCompactionMiddleware({
        run,
        systemPrompt,
        tools,
        signal,
        emit,
        createSummaryModel: () =>
          createChatModel({
            ...modelOptions,
            maxTokens: SUMMARY_TOKENS,
            temperature: 0,
            thinking: false,
            maxRetries: 0,
          }),
      })
    );
  }
  if (
    !executionLimitsDisabled(run) &&
    run.configuration?.disableModelCallLimit !== true
  )
    middleware.push(
      modelCallLimitMiddleware({
        runLimit: Math.min(
          Number(run.configuration?.maxModelCallsPerTask) || 150,
          500
        ),
        exitBehavior: "error",
      })
    );
  if (
    selectedProvider(workspace) === "generic-openai" &&
    modelOptions.thinking !== false
  ) {
    middleware.push(
      reasoningOnlyFallbackMiddleware(() =>
        createChatModel({ ...modelOptions, thinking: false })
      )
    );
  }
  if (context.approvalMode === "ask" && allowActions) {
    const whitelisted = new Set(
      await AgentSkillWhitelist.get(user?.id || null)
    );
    const interruptOn = Object.fromEntries(
      tools
        .map((tool) => tool.name)
        .filter(
          (name) =>
            !whitelisted.has(name) &&
            ![
              "filesystem_read",
              "filesystem_list",
              "filesystem_search",
              "memory_recall",
              "knowledge_search",
              "web_fetch",
              "activate_skill",
              "read_skill_resource",
              "update_plan",
            ].includes(name)
        )
        .map((name) => [
          name,
          {
            allowedDecisions: ["approve", "reject"],
            description: `Approve ${name} execution`,
          },
        ])
    );
    if (Object.keys(interruptOn).length)
      middleware.push(humanInTheLoopMiddleware({ interruptOn }));
  }

  return createAgent({
    name: `agent_${agent?.id || "default"}`,
    description: agent?.description || "AnythingLLM Agent",
    model,
    tools,
    systemPrompt,
    checkpointer: checkpointerOverride || (await getCheckpointer()),
    middleware,
  });
}

module.exports = { buildAgentGraph };
