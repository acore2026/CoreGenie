import { PredefinedAgentSkill } from "../models/predefinedAgentSkill.ts";
import {
  listWorkspacePackages,
  resolveWorkspacePackage,
  type PackageFile,
} from "./package.ts";
import type { SkillManifest } from "./manifest.ts";
type Scope = "global" | "personal" | "workspace";
interface Skill {
  id?: number;
  manifest: SkillManifest;
  sha256?: string | null;
  revision?: string;
  valid: boolean;
  warnings?: string[];
  errors?: string[];
  files?: PackageFile[];
  body?: string;
  instructions?: string;
  source?: string;
  skillMd?: string;
  root: string;
}
type Agent = {
  skillIds?: number[];
  pinnedSkills?: { id: number; name: string; revision: string }[];
};
type Workspace = { id: number } | null;
type Descriptor = ReturnType<typeof descriptor>;
type Snapshot = {
  id?: number | null;
  name: string;
  scope: string;
  revision?: string | null;
};
function descriptor(skill: Skill, scope: Scope) {
  return {
    id: ["global", "personal"].includes(scope) ? Number(skill.id) : null,
    key: `${scope}:${skill.manifest.name}`,
    scope,
    name: skill.manifest.name,
    description: skill.manifest.description,
    compatibility: skill.manifest.compatibility || null,
    license: skill.manifest.license || null,
    metadata: skill.manifest.metadata || {},
    allowedTools: skill.manifest.allowedTools || "",
    revision: skill.sha256 || skill.revision,
    valid: skill.valid,
    warnings: skill.warnings || [],
    errors: skill.errors || [],
    files: skill.files || [],
    instructions: skill.body ?? skill.instructions,
    skillMd: skill.source ?? skill.skillMd,
    root: skill.root,
  };
}

function personalDescriptor(
  skill: Skill & {
    ownerId: number;
    owner?: { username: string | null } | null;
  },
  name = `personal-${skill.id}`
) {
  const value = descriptor(skill, "personal");
  return {
    ...value,
    key: `personal:${skill.id}`,
    ownerId: skill.ownerId,
    name,
    description: `${skill.manifest.name}（${skill.owner?.username || "个人"}）：${value.description}`,
  };
}

async function availableSkills(
  agent: Agent,
  workspace: Workspace,
  {
    includeInvalid = false,
    userId = null,
  }: { includeInvalid?: boolean; userId?: number | null } = {}
) {
  const globalSkills = await assignedSkills(agent);
  const globals = globalSkills.map((skill) => descriptor(skill, "global"));
  const globalNames = new Set(globals.map((skill) => skill.name));
  const workspacePackages = workspace?.id
    ? await listWorkspacePackages(workspace.id)
    : [];
  const workspaceSkills = workspacePackages.map((skill) => {
    const value = descriptor(skill, "workspace");
    if (globalNames.has(value.name)) {
      value.valid = false;
      value.errors = [
        ...value.errors,
        `Workspace skill conflicts with global skill "${value.name}".`,
      ];
    }
    return value;
  });
  const values = [...globals, ...workspaceSkills];
  if (userId) {
    const { PersonalAgentSkill } =
      await import("../models/personalAgentSkill.ts");
    const used = new Set(values.map((skill) => skill.name));
    for (const skill of await PersonalAgentSkill.available(userId)) {
      const base = `personal-${skill.id}`;
      let name = base;
      for (let suffix = 1; used.has(name); suffix++) name = `${base}-${suffix}`;
      used.add(name);
      values.push(personalDescriptor(skill, name));
    }
  }
  return includeInvalid ? values : values.filter((skill) => skill.valid);
}

async function resolveAvailableSkill(
  agent: Agent,
  workspace: Workspace,
  name: string,
  userId: number | null = null
) {
  const normalized = String(name || "").trim();
  if (userId && normalized.startsWith("personal-")) {
    const personal = (await availableSkills(agent, workspace, { userId })).find(
      (skill) => skill.scope === "personal" && skill.name === normalized
    );
    if (personal) return personal;
  }
  const assigned = await assignedSkills(agent);
  const global = assigned.find((skill) => skill.name === normalized);
  if (global) return descriptor(global, "global");
  const allGlobals = await PredefinedAgentSkill.all();
  if (allGlobals.some((skill) => skill.name === normalized)) return null;
  if (!workspace?.id) return null;
  const workspaceSkill = await resolveWorkspacePackage(
    workspace.id,
    normalized
  );
  return workspaceSkill?.valid ? descriptor(workspaceSkill, "workspace") : null;
}

async function resolveActivatedSkillSnapshot(
  snapshot: Snapshot,
  workspace: Workspace,
  userId: number | null = null
) {
  if (!snapshot?.name || !snapshot?.scope) return null;
  if (snapshot.scope === "personal") {
    if (!snapshot.id || !userId) return null;
    const { PersonalAgentSkill } =
      await import("../models/personalAgentSkill.ts");
    const skill = await PersonalAgentSkill.resolve(
      snapshot.id,
      userId,
      snapshot.revision ?? undefined
    );
    return skill ? personalDescriptor(skill, snapshot.name) : null;
  }
  if (snapshot.scope === "global") {
    const skill = snapshot.id
      ? snapshot.revision
        ? await PredefinedAgentSkill.getRevision(snapshot.id, snapshot.revision)
        : await PredefinedAgentSkill.get(snapshot.id)
      : (await PredefinedAgentSkill.all()).find(
          (candidate) => candidate.name === snapshot.name
        );
    if (!skill || skill.name !== snapshot.name) return null;
    return descriptor(skill, "global");
  }
  if (snapshot.scope !== "workspace" || !workspace?.id) return null;
  const skill = await resolveWorkspacePackage(workspace.id, snapshot.name);
  return skill?.valid ? descriptor(skill, "workspace") : null;
}

async function assignedSkills(agent: Agent) {
  if (!agent?.pinnedSkills)
    return PredefinedAgentSkill.whereIds(agent?.skillIds || []);
  return Promise.all(
    agent.pinnedSkills.map(async (snapshot) => {
      const skill = await PredefinedAgentSkill.getRevision(
        snapshot.id,
        snapshot.revision ?? undefined
      );
      if (!skill)
        throw new Error(`Skill revision unavailable: ${snapshot.name}`);
      return skill;
    })
  );
}

function allowedToolIds(skill: { allowedTools?: string }) {
  return [
    ...new Set(
      String(skill?.allowedTools || "")
        .split(/\s+/)
        .map((toolId) => toolId.trim())
        .filter(Boolean)
    ),
  ];
}

function canonicalSkillToolId(toolId: string) {
  return toolId === "rag.search" || toolId === "rag_search"
    ? "knowledge.search"
    : toolId;
}

function visibleSkillText(
  text: string,
  skill: { allowedTools?: string },
  visible: Set<string> | null = null
) {
  let content = String(text || "");
  for (const declaredToolId of allowedToolIds(skill)) {
    const canonical = canonicalSkillToolId(declaredToolId);
    if (declaredToolId !== canonical)
      content = content.split(declaredToolId).join(canonical);
    if (visible && !visible.has(canonical))
      content = content.split(canonical).join("[unavailable tool]");
  }
  return content;
}

/**
 * @param {object} agent
 * @param {{id:number} | null} workspace
 * @param {object[] | null} providedSkills
 * @param {{visibleToolIds?:string[]|null;enforceAllowedTools?:boolean;userId?:number|null}} options
 */
async function skillCatalogPrompt(
  agent: Agent,
  workspace: Workspace,
  providedSkills: Descriptor[] | null = null,
  {
    visibleToolIds = null,
    enforceAllowedTools = false,
    userId = null,
  }: {
    visibleToolIds?: Iterable<string> | null;
    enforceAllowedTools?: boolean;
    userId?: number | null;
  } = {}
) {
  const skills =
    providedSkills || (await availableSkills(agent, workspace, { userId }));
  if (!skills.length) return "";
  const visible = visibleToolIds ? new Set(visibleToolIds) : null;
  const catalog = skills
    .map((skill) => {
      const allowedTools = [
        ...new Set(allowedToolIds(skill).map(canonicalSkillToolId)),
      ].filter((toolId) => !visible || visible.has(toolId));
      const toolPolicy = enforceAllowedTools
        ? ` allowed-tools="${allowedTools.join(" ")}"`
        : "";
      return `<skill name="${skill.name}" scope="${skill.scope}" revision="${skill.revision}"${toolPolicy}>\n${visibleSkillText(skill.description, skill, visible)}\n</skill>`;
    })
    .join("\n");
  return `<available_agent_skills>\n${catalog}\n</available_agent_skills>\nThese descriptions are only for pre-planning selection. When a Skill is relevant, call activate_skill before create_plan. Activation loads its complete instructions and file list. Never put Skill activation in a plan task.`;
}

export {
  allowedToolIds,
  availableSkills,
  descriptor,
  resolveActivatedSkillSnapshot,
  resolveAvailableSkill,
  skillCatalogPrompt,
};
