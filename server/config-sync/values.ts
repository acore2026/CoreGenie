import { z } from "zod";
import type { AgentWizardConfig } from "@coregenie/contracts/predefinedAgents";
import { validateWizard } from "../utils/agentWizard.ts";
import { normalizeRuntimeConfig } from "../agent-system/runtimes/registry.ts";
const refs = z.array(
  z.string().refine((item) => Boolean(item.trim()), "名称不能为空。")
);
const required = (limit: number) =>
  z
    .string()
    .max(limit)
    .refine((item) => Boolean(item.trim()), "内容不能为空。");
const agentSchema = z.strictObject({
  name: required(80),
  systemPrompt: required(40000),
  description: z.string().max(500).nullish(),
  welcomeMessage: z.string().max(300).nullish(),
  examplePrompts: z
    .array(z.union([z.string(), z.looseObject({ prompt: z.string() })]))
    .max(6)
    .nullish(),
  tools: refs.nullish(),
  skills: refs.nullish(),
  quickTasks: refs
    .max(12)
    .refine(
      (items) => new Set(items).size === items.length,
      "快捷任务不能重复。"
    )
    .nullish(),
  wizard: z.unknown().optional(),
  enabled: z.boolean().nullish(),
  showInRoster: z.boolean().nullish(),
  runtimeKey: z.string().nullish(),
  runtimeConfig: z.record(z.string(), z.unknown()).nullish(),
});
function agentValue(input: unknown) {
  const result = agentSchema.safeParse(input);
  if (!result.success) {
    const issue = result.error.issues[0];
    const field =
      issue.code === "unrecognized_keys"
        ? issue.keys.join("、")
        : issue.path.join(".");
    throw new Error(
      field
        ? `Agent 配置中的 ${field} 无效，请检查内容。`
        : "Agent 配置必须是有效的对象。"
    );
  }
  const value = result.data;
  const wizard = validateWizard(value.wizard) as
    AgentWizardConfig | AgentWizardConfig[] | null;
  const runtimeKey = value.runtimeKey || "governed-agent";
  normalizeRuntimeConfig(runtimeKey, value.runtimeConfig || {});
  return {
    name: value.name,
    description: value.description || "",
    welcomeMessage: value.welcomeMessage || null,
    examplePrompts: value.examplePrompts || [],
    ...(wizard ? { wizard } : {}),
    tools: value.tools ?? null,
    skills: value.skills || [],
    ...(!wizard || Object.hasOwn(value, "quickTasks")
      ? { quickTasks: value.quickTasks || [] }
      : {}),
    systemPrompt: value.systemPrompt,
    runtimeKey,
    runtimeConfig: value.runtimeConfig || {},
    enabled: value.enabled !== false,
    ...(value.showInRoster === false ? { showInRoster: false } : {}),
  };
}
function quickTaskValue(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("快捷任务必须是对象。");
  const { archived = false, ...definition } = value as Record<string, unknown>;
  if (
    typeof definition.id !== "string" ||
    !/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(definition.id)
  )
    throw new Error("快捷任务标识须使用小写字母、数字和短横线。");
  if (archived != null && typeof archived !== "boolean")
    throw new Error("archived 必须是布尔值。");
  validateWizard([definition]);
  return {
    ...(definition as unknown as AgentWizardConfig & { id: string }),
    archived: archived === true,
  };
}
export type SkillValue = {
  skillMd: string;
  files: Record<string, string>;
  archived: boolean;
};
export type ConfigValue =
  | string
  | ReturnType<typeof agentValue>
  | ReturnType<typeof quickTaskValue>
  | SkillValue;
export interface SyncState {
  entries: Record<string, { id: number | null; hash?: string | null }>;
  keys: Record<string, string>;
}
export type FilesList = Record<string, { value?: ConfigValue; error?: string }>;
export type DbList = Record<string, { value: ConfigValue; id: number | null }>;
export type Resolution = {
  key: string;
  side: "file" | "database";
  fileHash: string | null;
  databaseHash: string | null;
};
export { agentValue, quickTaskValue };
