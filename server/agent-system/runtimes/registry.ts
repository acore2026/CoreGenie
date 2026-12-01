import { z } from "zod";
import { ResourceRegistry } from "../../resources/registry.ts";

const DEFAULT_RUNTIME_KEY = "governed-agent";
const LEGACY_DEFAULT_RUNTIME_KEY = "default-react";
const EVIDENCE_RESEARCH_RUNTIME_KEY = "evidence-research";

const roleModelSchema = z
  .object({
    attachmentMode: z.enum(["parsed", "workspace_file"]).default("parsed"),
    workflow: z.enum(["3gpp-markdown-conversion"]).optional(),
    thinking: z.boolean().optional(),
    publicationRequiresCoverage: z.boolean().optional(),
    plannerModel: z.string().trim().min(1).nullable().optional(),
    controllerModel: z.string().trim().min(1).nullable().optional(),
    workerModel: z.string().trim().min(1).nullable().optional(),
    reviewerModel: z.string().trim().min(1).nullable().optional(),
    visionModel: z.string().trim().min(1).nullable().optional(),
    requiredCompletionTools: z
      .array(z.string().trim().min(1))
      .max(20)
      .default([]),
  })
  .strip();

const loadLegacy = () => import("./default.js");
const loadGoverned = async () => (await import("./governed.js")).default;
const loadResearch = () => import("./evidenceResearch.js");
type RuntimeModule = Awaited<
  ReturnType<typeof loadLegacy | typeof loadGoverned | typeof loadResearch>
>;
interface RuntimeDefinition {
  id: string;
  version: number;
  label: string;
  description: string;
  experimental: boolean;
  hidden: boolean;
  modelRoles: string[];
  configSchema: z.ZodType<Record<string, unknown>>;
  load: () => Promise<RuntimeModule>;
}
const runtimeRegistry = new ResourceRegistry<RuntimeDefinition>(
  "Agent runtime"
);

runtimeRegistry.register({
  id: LEGACY_DEFAULT_RUNTIME_KEY,
  version: 1,
  label: "ReAct",
  description: "在一个连续会话中思考、调用工具并完成任务。",
  experimental: false,
  hidden: false,
  modelRoles: [],
  configSchema: z
    .object({
      maxRuntimeMs: z.number().int().min(60_000).max(3_600_000).optional(),
      attachmentMode: z.enum(["parsed", "workspace_file"]).optional(),
      maxModelCallsPerTask: z.number().int().min(1).max(60).optional(),
      disableModelCallLimit: z.boolean().optional(),
      visionModel: z.string().trim().min(1).nullable().optional(),
    })
    .strip(),
  load: loadLegacy,
});

runtimeRegistry.register({
  id: DEFAULT_RUNTIME_KEY,
  version: 1,
  label: "Orchestrated",
  description:
    "先制定任务计划，再分步执行和检查结果；适合较长、需要产物的任务。",
  experimental: false,
  hidden: false,
  modelRoles: ["controller", "worker", "reviewer", "vision"],
  configSchema: roleModelSchema,
  load: loadGoverned,
});

runtimeRegistry.register({
  id: EVIDENCE_RESEARCH_RUNTIME_KEY,
  version: 1,
  label: "研究",
  description: "规划研究、并行查找资料、检查遗漏，并生成带参考资料的回答。",
  experimental: true,
  hidden: false,
  modelRoles: ["planner", "worker", "reviewer"],
  configSchema: roleModelSchema,
  load: loadResearch,
});

function runtimeDefinition(key = DEFAULT_RUNTIME_KEY) {
  const definition =
    runtimeRegistry.get(key || DEFAULT_RUNTIME_KEY) ||
    runtimeRegistry.get(DEFAULT_RUNTIME_KEY);
  if (!definition) throw new Error("Default runtime is not installed.");
  return definition;
}

function requireRuntime(key: string, version: number | null = null) {
  const definition = runtimeRegistry.get(key);
  if (!definition) throw new Error(`Agent runtime "${key}" is not installed.`);
  if (version !== null && Number(version) !== definition.version)
    throw new Error(
      `Agent runtime "${key}" version ${version} is unavailable.`
    );
  return definition.load().then((runtime) => ({ definition, runtime }));
}

function normalizeRuntimeConfig(key: string, value: unknown = {}) {
  const definition = runtimeRegistry.get(key);
  if (!definition) throw new Error(`Unknown Agent runtime "${key}".`);
  const parsed = definition.configSchema.safeParse(value || {});
  if (!parsed.success)
    throw new Error(
      parsed.error.issues[0]?.message || "Invalid Agent runtime configuration."
    );
  return parsed.data;
}

function runtimeOptions() {
  return runtimeRegistry
    .list()
    .filter((runtime) => !runtime.hidden)
    .map((runtime) => ({
      key: runtime.id,
      version: runtime.version,
      label: runtime.label,
      description: runtime.description,
      experimental: runtime.experimental,
      modelRoles: runtime.modelRoles,
    }));
}

export {
  DEFAULT_RUNTIME_KEY,
  LEGACY_DEFAULT_RUNTIME_KEY,
  EVIDENCE_RESEARCH_RUNTIME_KEY,
  normalizeRuntimeConfig,
  requireRuntime,
  runtimeDefinition,
  runtimeOptions,
  runtimeRegistry,
};
