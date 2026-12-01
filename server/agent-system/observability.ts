import { readFileSync } from "node:fs";
import path from "node:path";
import { serverRoot } from "../utils/paths.mts";
import { record } from "./message.ts";
import { errorMessage } from "../utils/errors/message.ts";
import type { ToolRun } from "../tools/context.ts";
import type { RunnableConfig } from "@langchain/core/runnables";
import type { LLMResult } from "@langchain/core/outputs";
import type { NodeSDK } from "@opentelemetry/sdk-node";
import type { SpanExporter, ReadableSpan } from "@opentelemetry/sdk-trace-base";
import type { LangfuseSpanProcessor } from "@langfuse/otel" with {
  "resolution-mode": "import",
};
import crypto from "node:crypto";
import { LLMPerformanceMonitor } from "../utils/helpers/chat/LLMPerformanceMonitor.ts";
const { version: packageVersion } = JSON.parse(
  readFileSync(path.join(serverRoot, "package.json"), "utf8")
);

const LOG_PREFIX = "\x1b[36m[Langfuse]\x1b[0m";
const REDACTED = "[REDACTED]";
const MEDIA_OMITTED = "[MEDIA OMITTED]";
const DEFAULT_LANGFUSE_BASE_URL = "https://cloud.langfuse.com";
const MAX_ATTRIBUTE_LENGTH = 200;
const DEFAULT_RELEASE = `anythingllm-${packageVersion}`;
const DEFAULT_SERVICE_NAME = "anythingllm-agent-runtime";
const NOISY_LANGCHAIN_SPANS = new Set([
  "__start__",
  "RunnableLambda",
  "ToolCallLimitMiddleware.after_agent",
  "ToolCallLimitMiddleware.after_model",
  "ToolCallLimitMiddleware.before_model",
  "ModelCallLimitMiddleware.after_agent",
  "ModelCallLimitMiddleware.after_model",
  "ModelCallLimitMiddleware.before_model",
]);

type Configuration = ReturnType<typeof langfuseConfiguration>;
let runtime: {
  configuration: Configuration;
  processor: LangfuseSpanProcessor;
  sdk: NodeSDK;
} | null = null;
let initialization: ReturnType<typeof startTracing> | undefined;
let shutdownRegistered = false;

function envBoolean(value: unknown, fallback = false) {
  if (value === undefined || value === null || value === "") return fallback;
  return !["0", "false", "no", "off"].includes(String(value).toLowerCase());
}

function numberBetween(
  value: unknown,
  fallback: number,
  minimum: number,
  maximum: number
) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < minimum || parsed > maximum)
    return fallback;
  return parsed;
}

function normalizedBaseUrl(value = DEFAULT_LANGFUSE_BASE_URL) {
  return String(value || DEFAULT_LANGFUSE_BASE_URL).replace(/\/+$/, "");
}

function noProxyMatches(url: string, noProxy = "") {
  const target = new URL(url);
  const hostname = target.hostname.toLowerCase();
  const port = target.port || (target.protocol === "https:" ? "443" : "80");
  return String(noProxy)
    .split(",")
    .map((entry) => entry.trim().toLowerCase())
    .filter(Boolean)
    .some((entry) => {
      if (entry === "*") return true;
      const [rawHost, rawPort] = entry.split(":");
      if (rawPort && rawPort !== port) return false;
      const expected = rawHost.replace(/^\./, "");
      return hostname === expected || hostname.endsWith(`.${expected}`);
    });
}

function resolveProxyUrl(baseUrl: string, environment = process.env) {
  if (
    noProxyMatches(baseUrl, environment.NO_PROXY || environment.no_proxy || "")
  )
    return null;
  return (
    environment.LANGFUSE_PROXY_URL ||
    environment.HTTPS_PROXY ||
    environment.https_proxy ||
    environment.HTTP_PROXY ||
    environment.http_proxy ||
    null
  );
}

function isDataUri(value: string) {
  return /^data:[^;,]+(?:;[^,]*)?,/i.test(value);
}

function transformValue(
  value: unknown,
  { redact = false, key = "" } = {}
): unknown {
  if (typeof value === "string") {
    if (isDataUri(value)) return MEDIA_OMITTED;
    if (!redact) return value;
    const preserve = new Set([
      "agentId",
      "agentName",
      "id",
      "mode",
      "model",
      "name",
      "role",
      "runId",
      "runtimeKey",
      "runtimeVersion",
      "source",
      "status",
      "threadId",
      "tool",
      "toolId",
      "type",
      "userId",
      "workspaceId",
    ]);
    return preserve.has(key) ? value : REDACTED;
  }
  if (Array.isArray(value))
    return value.map((entry) => transformValue(entry, { redact, key }));
  if (record(value))
    return Object.fromEntries(
      Object.entries(value).map(([entryKey, entry]) => [
        entryKey,
        transformValue(entry, { redact, key: entryKey }),
      ])
    );
  return value;
}

function maskTraceData(data: unknown, { captureContent = true } = {}) {
  if (typeof data !== "string")
    return transformValue(data, { redact: !captureContent });
  try {
    return JSON.stringify(
      transformValue(JSON.parse(data), { redact: !captureContent })
    );
  } catch {
    if (isDataUri(data)) return MEDIA_OMITTED;
    return captureContent ? data : REDACTED;
  }
}

function langfuseConfiguration(environment = process.env) {
  const publicKey = environment.LANGFUSE_PUBLIC_KEY;
  const secretKey = environment.LANGFUSE_SECRET_KEY;
  const explicitlyEnabled = envBoolean(environment.LANGFUSE_ENABLED, true);
  const enabled = Boolean(explicitlyEnabled && publicKey && secretKey);
  const baseUrl = normalizedBaseUrl(environment.LANGFUSE_BASE_URL);
  return {
    enabled,
    publicKey,
    secretKey,
    baseUrl,
    proxyUrl: resolveProxyUrl(baseUrl, environment),
    captureContent: envBoolean(environment.LANGFUSE_CAPTURE_CONTENT, true),
    sampleRate: numberBetween(environment.LANGFUSE_SAMPLE_RATE, 1, 0, 1),
    timeoutSeconds: numberBetween(environment.LANGFUSE_TIMEOUT, 5, 1, 300),
    environment: environment.LANGFUSE_TRACING_ENVIRONMENT || undefined,
    release: environment.LANGFUSE_RELEASE || DEFAULT_RELEASE,
    serviceName: environment.OTEL_SERVICE_NAME || DEFAULT_SERVICE_NAME,
  };
}

async function createProxyExporter(
  configuration: Configuration,
  proxyUrl: string
): Promise<SpanExporter> {
  const [{ OTLPTraceExporter }, { HttpsProxyAgent }] = await Promise.all([
    import("@opentelemetry/exporter-trace-otlp-http"),
    import("https-proxy-agent"),
  ]);
  const authorization = Buffer.from(
    `${configuration.publicKey}:${configuration.secretKey}`
  ).toString("base64");
  const exporter = new OTLPTraceExporter({
    url: `${configuration.baseUrl}/api/public/otel/v1/traces`,
    headers: {
      Authorization: `Basic ${authorization}`,
      "x-langfuse-public-key": configuration.publicKey ?? "",
      "x-langfuse-sdk-name": "anythingllm",
    },
    timeoutMillis: configuration.timeoutSeconds * 1_000,
    httpAgentOptions: () => new HttpsProxyAgent(proxyUrl),
  });
  return {
    export(spans, callback) {
      exporter.export(spans, (result) => {
        if (result.code !== 0)
          console.error(
            `${LOG_PREFIX} Export failed: ${result.error?.message || "unknown OTLP error"}`
          );
        callback(result);
      });
    },
    shutdown: () => exporter.shutdown(),
  };
}

function shouldExportLangfuseSpan(
  otelSpan: ReadableSpan,
  defaultFilter: (span: ReadableSpan) => boolean
) {
  if (NOISY_LANGCHAIN_SPANS.has(otelSpan?.name)) return false;
  return defaultFilter(otelSpan);
}

function initializeLangfuse(environment = process.env) {
  return (initialization ??= startTracing(environment));
}

async function startTracing(environment: NodeJS.ProcessEnv) {
  const configuration = langfuseConfiguration(environment);
  if (!configuration.enabled) {
    console.log(`${LOG_PREFIX} Agent tracing disabled.`);
    return null;
  }

  try {
    const [
      { NodeSDK },
      { TraceIdRatioBasedSampler },
      { LangfuseSpanProcessor, isDefaultExportSpan },
    ] = await Promise.all([
      import("@opentelemetry/sdk-node"),
      import("@opentelemetry/sdk-trace-base"),
      import("@langfuse/otel"),
    ]);
    const processor = new LangfuseSpanProcessor({
      publicKey: configuration.publicKey,
      secretKey: configuration.secretKey,
      baseUrl: configuration.baseUrl,
      timeout: configuration.timeoutSeconds,
      environment: configuration.environment,
      release: configuration.release,
      exporter: configuration.proxyUrl
        ? await createProxyExporter(configuration, configuration.proxyUrl)
        : undefined,
      mask: ({ data }) =>
        maskTraceData(data, {
          captureContent: configuration.captureContent,
        }),
      shouldExportSpan: ({ otelSpan }) =>
        shouldExportLangfuseSpan(otelSpan, isDefaultExportSpan),
      mediaUploadEnabled: false,
    });
    const sdk = new NodeSDK({
      serviceName: configuration.serviceName,
      sampler: new TraceIdRatioBasedSampler(configuration.sampleRate),
      spanProcessors: [processor],
    });
    sdk.start();
    runtime = { configuration, processor, sdk };
    if (!shutdownRegistered) {
      shutdownRegistered = true;
      for (const signal of ["SIGTERM", "SIGINT"]) {
        process.once(signal, () => {
          const timer = setTimeout(() => process.exit(0), 2_000);
          shutdownLangfuse().finally(() => {
            clearTimeout(timer);
            process.exit(0);
          });
        });
      }
    }
    const destination = new URL(configuration.baseUrl).host;
    console.log(
      `${LOG_PREFIX} Agent tracing enabled for ${destination} (${configuration.proxyUrl ? "proxy" : "direct"}, content ${configuration.captureContent ? "enabled" : "hidden"}, sample ${configuration.sampleRate}).`
    );
    return runtime;
  } catch (error) {
    console.error(
      `${LOG_PREFIX} Initialization failed: ${errorMessage(error)}`
    );
    runtime = null;
    return null;
  }
}

function langfuseEnabled() {
  return Boolean(runtime);
}

function compactIdentifier(value: unknown, prefix: string) {
  const normalized = String(value || "anonymous")
    .replace(/[^\x20-\x7E]/g, "_")
    .slice(0, 1_000);
  const candidate = `${prefix}:${normalized}`;
  if (candidate.length <= MAX_ATTRIBUTE_LENGTH) return candidate;
  return `${prefix}:sha256:${crypto.createHash("sha256").update(candidate).digest("hex")}`;
}

function stableSerialize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stableSerialize);
  if (record(value))
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((key) => [key, stableSerialize(value[key])])
    );
  return value;
}

function agentConfigRevision(runtimeSnapshot: Record<string, unknown> = {}) {
  const comparable = {
    agent: runtimeSnapshot.agent || null,
    provider: runtimeSnapshot.provider || null,
    roleModels: runtimeSnapshot.roleModels || {},
    runtimeConfig: runtimeSnapshot.runtimeConfig || {},
    selectedModel: runtimeSnapshot.selectedModel || null,
  };
  return crypto
    .createHash("sha256")
    .update(JSON.stringify(stableSerialize(comparable)))
    .digest("hex");
}

async function agentTraceId(runId: string) {
  const { createTraceId } = await import("@langfuse/tracing");
  return createTraceId(`anythingllm-agent-run:${runId}`);
}

function traceAttributes(run: ToolRun) {
  const apiSessionId = run.configuration?.apiSessionId;
  const conversation = apiSessionId
    ? `api:${apiSessionId}:workspace:${run.workspace_id}:user:${run.user_id || "anonymous"}`
    : run.configuration?.conversationId
      ? `thread:${run.configuration.conversationId}`
      : `workspace:${run.workspace_id}:thread:${run.thread_id || "root"}:user:${run.user_id || "anonymous"}`;
  const segment = run.configuration?.recover
    ? "recovery"
    : run.configuration?.resume
      ? "resume"
      : "initial";
  const agent = run.runtimeSnapshot?.agent;
  const skills =
    record(agent) && Array.isArray(agent.skills)
      ? agent.skills.filter(record)
      : [];
  const skillNames = skills
    .map((skill) => String(skill?.name || "").trim())
    .filter(Boolean);
  const is3gppReview = skillNames.includes("3gpp-review");
  const configRevision = agentConfigRevision(run.runtimeSnapshot);
  const evaluation = record(run.configuration?.evaluation)
    ? run.configuration.evaluation
    : null;
  return {
    userId: compactIdentifier(run.user_id || "anonymous", "user"),
    sessionId: compactIdentifier(conversation, "conversation"),
    tags: [
      "anythingllm",
      `mode:${run.mode}`,
      `source:${run.source}`,
      `runtime:${run.runtimeKey || "default-react"}`,
      segment,
      ...(evaluation ? ["evaluation"] : []),
      ...(is3gppReview ? ["feature:3gpp-review", "skill:3gpp-review"] : []),
    ],
    metadata: {
      runId: String(run.id),
      workspaceId: String(run.workspace_id),
      threadId: String(run.thread_id || "root"),
      ...(run.configuration?.conversationId
        ? { conversationId: String(run.configuration.conversationId) }
        : {}),
      agentId: String(run.agent_id || "default"),
      mode: String(run.mode),
      source: String(run.source),
      approvalMode: String(run.configuration?.approvalMode || "always_allow"),
      segment,
      model: String(run.configuration?.model || "workspace-default"),
      runtimeKey: String(run.runtimeKey || "default-react"),
      runtimeVersion: String(run.runtimeVersion || 1),
      agentConfigRevision: configRevision,
      ...(evaluation
        ? {
            evaluationId: String(evaluation.evaluationId || "unknown"),
            evaluationSuiteId: String(evaluation.suiteId || "unknown"),
            evaluationCaseId: String(evaluation.caseId || "unknown"),
            evaluationAttempt: String(evaluation.attempt || 1),
          }
        : {}),
      ...(skillNames.length ? { skillNames: skillNames.join(",") } : {}),
      ...(skills.length
        ? {
            skillRevisions: skills
              .map(
                (skill) =>
                  `${String(skill?.name || "unknown")}@${String(
                    skill?.revision || "unversioned"
                  )}`
              )
              .join(","),
          }
        : {}),
    },
    version: `${run.runtimeKey || "default-react"}@${run.runtimeVersion || 1}+agent-${configRevision.slice(0, 12)}`,
    segment,
  };
}

function stringContent(value: unknown): string {
  if (typeof value === "string") return value;
  if (value === null || value === undefined) return "";
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

function hasReportedTokenUsage(output: LLMResult) {
  const tokenUsage = output?.llmOutput?.tokenUsage;
  if (
    tokenUsage &&
    Object.values(tokenUsage).some(
      (value) => typeof value === "number" && Number.isFinite(value)
    )
  )
    return true;
  return (output?.generations || []).some((group) =>
    (group || []).some((generation) => {
      const message = "message" in generation ? generation.message : null;
      const usage = record(message) ? message.usage_metadata : null;
      return (
        usage &&
        Object.values(usage).some(
          (value) => typeof value === "number" && Number.isFinite(value)
        )
      );
    })
  );
}

function estimateTokenUsage(
  inputs: unknown[] = [],
  output: LLMResult | null = null
) {
  const promptTokens = LLMPerformanceMonitor.countTokens(
    inputs.map((content) => ({ content: stringContent(content) }))
  );
  const completionText = (output?.generations || [])
    .flatMap((group) => group || [])
    .map((generation) =>
      stringContent(
        ("message" in generation && record(generation.message)
          ? generation.message.content
          : null) ??
          generation?.text ??
          ""
      )
    )
    .join("\n");
  const completionTokens = LLMPerformanceMonitor.countTokens([
    { content: completionText },
  ]);
  return {
    promptTokens,
    completionTokens,
    totalTokens: promptTokens + completionTokens,
  };
}

function rootInput(run: ToolRun) {
  return {
    prompt: run.prompt,
    attachments: (Array.isArray(run.attachments)
      ? run.attachments.filter(record)
      : []
    ).map((attachment) => ({
      name: attachment?.name || attachment?.filename || null,
      type: attachment?.mime || attachment?.type || null,
    })),
  };
}

function subagentObservationName(input: unknown) {
  try {
    const parsed = typeof input === "string" ? JSON.parse(input) : input;
    const agentId = parsed?.agent_id;
    return agentId ? `subagent-${agentId}` : "subagent";
  } catch {
    return "subagent";
  }
}

function compactAgentToolOutput(result: unknown) {
  if (!record(result)) return result;
  const data = record(result.data) ? result.data : {};
  const usefulData = Object.fromEntries(
    [
      "name",
      "scope",
      "revision",
      "skillRoot",
      "tdoc",
      "meetingFolder",
      "officialUrl",
      "cachedDownload",
      "markdownPath",
      "archivePath",
      "imageCount",
      "embeddedCount",
      "warnings",
    ]
      .filter((key) => data[key] !== undefined)
      .map((key) => [key, data[key]])
  );
  return {
    ok: result.ok,
    code: result.code,
    summary: result.summary,
    ...(Object.keys(usefulData).length ? { data: usefulData } : {}),
    ...(Array.isArray(result.artifactIds) && result.artifactIds.length
      ? { artifactIds: result.artifactIds }
      : {}),
  };
}

function withLangfuseModel(
  extraParams: Record<string, unknown> | undefined,
  metadata: Record<string, unknown> | undefined,
  serializedModel: unknown = null,
  fallbackModel: unknown = null
) {
  const invocationParams = record(extraParams?.invocation_params)
    ? extraParams.invocation_params
    : {};
  const kwargs =
    record(serializedModel) && record(serializedModel.kwargs)
      ? serializedModel.kwargs
      : {};
  const model =
    invocationParams.model ||
    invocationParams.model_name ||
    metadata?.ls_model_name ||
    kwargs.model ||
    kwargs.modelName ||
    kwargs.model_name ||
    fallbackModel;
  if (!model) return extraParams;
  return {
    ...(extraParams || {}),
    invocation_params: { ...invocationParams, model },
  };
}

function ensureLangfuseResponseModel(output: LLMResult, model: unknown) {
  if (!model) return output;
  const generation = output?.generations?.at?.(-1)?.at?.(-1);
  const message =
    generation && "message" in generation ? generation.message : null;
  if (!record(message)) return output;
  const metadata = record(message.response_metadata)
    ? message.response_metadata
    : {};
  message.response_metadata = {
    ...metadata,
    model_name: metadata.model_name || model,
  };
  return output;
}

async function createAgentCallbackHandler({
  defaultModel = null,
  roleModels = {},
}: { defaultModel?: unknown; roleModels?: Record<string, unknown> } = {}) {
  const { CallbackHandler } = await import("@langfuse/langchain");
  type Handler = InstanceType<typeof CallbackHandler>;
  const { startActiveObservation } = await import("@langfuse/tracing");

  return new (class AgentCallbackHandler extends CallbackHandler {
    // Langfuse tracks callback parents in runMap. Sharing it keeps delegated spans nested.
    tokenInputs = new Map<
      string,
      { inputs: unknown[]; metadata: Record<string, unknown>; model: unknown }
    >();

    async handleChatModelStart(
      ...args: Parameters<Handler["handleChatModelStart"]>
    ) {
      const [
        llm,
        messages,
        runId,
        parentRunId,
        extraParams,
        tags,
        metadata,
        name,
      ] = args;
      const role = metadata?.role || (metadata?.taskId ? "worker" : null);
      const normalizedParams = withLangfuseModel(
        extraParams,
        metadata,
        llm,
        (typeof role === "string" ? roleModels[role] : null) || defaultModel
      );
      this.tokenInputs.set(runId, {
        inputs: (messages || []).flatMap((group) =>
          (group || []).map((message) => message?.content ?? message)
        ),
        metadata: metadata || {},
        model: record(normalizedParams?.invocation_params)
          ? normalizedParams.invocation_params.model
          : null,
      });
      return super.handleChatModelStart(
        llm,
        messages,
        runId,
        parentRunId,
        normalizedParams,
        tags,
        metadata,
        name
      );
    }

    async handleLLMStart(...args: Parameters<Handler["handleLLMStart"]>) {
      const [
        llm,
        prompts,
        runId,
        parentRunId,
        extraParams,
        tags,
        metadata,
        name,
      ] = args;
      const role = metadata?.role || (metadata?.taskId ? "worker" : null);
      const normalizedParams = withLangfuseModel(
        extraParams,
        metadata,
        llm,
        (typeof role === "string" ? roleModels[role] : null) || defaultModel
      );
      this.tokenInputs.set(runId, {
        inputs: prompts || [],
        metadata: metadata || {},
        model: record(normalizedParams?.invocation_params)
          ? normalizedParams.invocation_params.model
          : null,
      });
      return super.handleLLMStart(
        llm,
        prompts,
        runId,
        parentRunId,
        normalizedParams,
        tags,
        metadata,
        name
      );
    }

    async handleLLMEnd(...args: Parameters<Handler["handleLLMEnd"]>) {
      const [output, runId, parentRunId] = args;
      const captured = this.tokenInputs.get(runId);
      this.tokenInputs.delete(runId);
      ensureLangfuseResponseModel(output, captured?.model || defaultModel);
      if (captured && !hasReportedTokenUsage(output)) {
        output.llmOutput = {
          ...(output.llmOutput || {}),
          tokenUsage: estimateTokenUsage(captured.inputs, output),
        };
        this["runMap"].get(runId)?.update({
          metadata: {
            ...captured.metadata,
            usageEstimated: true,
            usageEstimator: "js-tiktoken/cl100k_base",
          },
        });
      }
      return super.handleLLMEnd(output, runId, parentRunId);
    }

    async handleToolStart(...args: Parameters<Handler["handleToolStart"]>) {
      const [tool, input, runId, parentRunId, tags, metadata, name] = args;
      const toolName = name ?? tool?.id?.at?.(-1)?.toString();
      if (toolName !== "call_agent")
        return super.handleToolStart(
          tool,
          input,
          runId,
          parentRunId,
          tags,
          metadata,
          name
        );

      try {
        const parentSpanContext = parentRunId
          ? this["runMap"].get(parentRunId)?.otelSpan.spanContext()
          : undefined;
        const observation = startActiveObservation(
          subagentObservationName(input),
          (agent) => {
            agent.update({
              input,
              metadata: {
                ...(metadata || {}),
                ...(tags?.length ? { tags } : {}),
                dispatchTool: "call_agent",
              },
            });
            return agent;
          },
          { asType: "agent", parentSpanContext, endOnExit: false }
        );
        this["runMap"].set(runId, observation);
      } catch (error) {
        this.logger.debug(
          error instanceof Error ? errorMessage(error) : String(error)
        );
      }
    }
  })();
}

async function withAgentTrace<
  T extends { status: string; finalResponse?: string | null } | null,
>(run: ToolRun, operation: (config: RunnableConfig) => Promise<T>) {
  if (!runtime) return operation({});
  let operationStarted = false;
  let operationResult;
  let operationError;
  try {
    const { propagateAttributes, startActiveObservation } =
      await import("@langfuse/tracing");
    const attributes = traceAttributes(run);
    const traceId = await agentTraceId(run.id);
    const parentSpanContext = {
      traceId,
      spanId: crypto.randomBytes(8).toString("hex"),
      traceFlags: 1,
    };
    return await startActiveObservation(
      "agent-run",
      async (observation) => {
        const input = rootInput(run);
        observation.update({
          input,
          metadata: { segment: attributes.segment },
          version: attributes.version,
        });
        return propagateAttributes(
          {
            traceName: "anythingllm-agent-run",
            userId: attributes.userId,
            sessionId: attributes.sessionId,
            tags: attributes.tags,
            metadata: attributes.metadata,
            version: attributes.version,
          },
          async () => {
            const handler = await createAgentCallbackHandler({
              defaultModel: run.runtimeSnapshot?.selectedModel || null,
              roleModels: record(run.runtimeSnapshot?.roleModels)
                ? run.runtimeSnapshot.roleModels
                : {},
            });
            operationStarted = true;
            try {
              const result = await operation({
                callbacks: [handler],
                runName: "anythingllm-agent",
                tags: attributes.tags,
                metadata: attributes.metadata,
              });
              observation.update({
                output: {
                  status: result?.status || "completed",
                  response: result?.finalResponse || null,
                },
              });
              operationResult = result;
              return result;
            } catch (error) {
              operationError = error;
              observation.update({
                level: "ERROR",
                statusMessage: errorMessage(error),
                output: { status: "failed", error: errorMessage(error) },
              });
              throw error;
            }
          }
        );
      },
      { asType: "agent", parentSpanContext }
    );
  } catch (error) {
    if (operationStarted) {
      if (operationError) throw operationError;
      console.error(
        `${LOG_PREFIX} Trace finalization failed: ${errorMessage(error)}`
      );
      return operationResult;
    }
    console.error(`${LOG_PREFIX} Trace setup failed: ${errorMessage(error)}`);
    return operation({});
  }
}

async function withRetrieverTrace<T>(
  name: string,
  input: unknown,
  operation: () => Promise<T>
) {
  if (!runtime) return operation();
  const { startActiveObservation } = await import("@langfuse/tracing");
  return startActiveObservation(
    name,
    async (observation) => {
      observation.update({ input });
      try {
        const result = await operation();
        observation.update({
          output: result,
          metadata: { resultCount: Array.isArray(result) ? result.length : 0 },
        });
        return result;
      } catch (error) {
        observation.update({
          level: "ERROR",
          statusMessage: errorMessage(error),
        });
        throw error;
      }
    },
    { asType: "retriever" }
  );
}

async function withAgentStepTrace<T>(
  name: string,
  {
    input = null,
    metadata = {},
  }: { input?: unknown; metadata?: Record<string, unknown> } = {},
  operation: () => Promise<T>
) {
  if (!runtime) return operation();
  const { startActiveObservation } = await import("@langfuse/tracing");
  return startActiveObservation(
    name,
    async (observation) => {
      observation.update({ input, metadata });
      try {
        const result = await operation();
        observation.update({ output: result });
        return result;
      } catch (error) {
        observation.update({
          level: "ERROR",
          statusMessage: errorMessage(error),
          output: { error: errorMessage(error) },
        });
        throw error;
      }
    },
    { asType: "agent" }
  );
}

async function withAgentToolTrace<T>(
  name: string,
  {
    input = null,
    metadata = {},
  }: { input?: unknown; metadata?: Record<string, unknown> } = {},
  operation: () => Promise<T>
) {
  if (!runtime) return operation();
  const { startActiveObservation } = await import("@langfuse/tracing");
  return startActiveObservation(
    name,
    async (observation) => {
      observation.update({ input, metadata });
      try {
        const result = await operation();
        observation.update({ output: compactAgentToolOutput(result) });
        if (record(result) && result.ok === false)
          observation.update({
            level: "ERROR",
            statusMessage: String(
              result.summary || result.code || "Tool failed"
            ),
          });
        return result;
      } catch (error) {
        observation.update({
          level: "ERROR",
          statusMessage: errorMessage(error),
          output: { error: errorMessage(error) },
        });
        throw error;
      }
    },
    { asType: "tool" }
  );
}

function childRunnableConfig(
  config: RunnableConfig = {},
  {
    tags = [],
    metadata = {},
  }: { tags?: string[]; metadata?: Record<string, unknown> } = {}
) {
  return {
    ...(config.callbacks ? { callbacks: config.callbacks } : {}),
    tags: [...(config.tags || []), ...tags],
    metadata: { ...(config.metadata || {}), ...metadata },
  };
}

async function flushLangfuse() {
  if (!runtime) return;
  await runtime.processor
    .forceFlush()
    .catch((error) =>
      console.error(`${LOG_PREFIX} Flush failed: ${errorMessage(error)}`)
    );
}

async function shutdownLangfuse() {
  if (!runtime) return;
  const active = runtime;
  runtime = null;
  await active.sdk
    .shutdown()
    .catch((error) =>
      console.error(`${LOG_PREFIX} Shutdown failed: ${errorMessage(error)}`)
    );
}

export {
  agentConfigRevision,
  agentTraceId,
  childRunnableConfig,
  compactIdentifier,
  compactAgentToolOutput,
  envBoolean,
  estimateTokenUsage,
  ensureLangfuseResponseModel,
  hasReportedTokenUsage,
  flushLangfuse,
  initializeLangfuse,
  langfuseConfiguration,
  langfuseEnabled,
  maskTraceData,
  noProxyMatches,
  resolveProxyUrl,
  shouldExportLangfuseSpan,
  shutdownLangfuse,
  traceAttributes,
  subagentObservationName,
  withLangfuseModel,
  withAgentTrace,
  withAgentStepTrace,
  withAgentToolTrace,
  withRetrieverTrace,
};
