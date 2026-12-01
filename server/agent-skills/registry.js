const { PredefinedAgentSkill } = require("../models/predefinedAgentSkill.ts");
const { listWorkspacePackages, resolveWorkspacePackage } = require("./package");

function descriptor(skill, scope) {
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

function personalDescriptor(skill, name = `personal-${skill.id}`) {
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
  agent,
  workspace,
  { includeInvalid = false, userId = null } = {}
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
    const { PersonalAgentSkill } = require("../models/personalAgentSkill.ts");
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

async function resolveAvailableSkill(agent, workspace, name, userId = null) {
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
  snapshot,
  workspace,
  userId = null
) {
  if (!snapshot?.name || !snapshot?.scope) return null;
  if (snapshot.scope === "personal") {
    const { PersonalAgentSkill } = require("../models/personalAgentSkill.ts");
    const skill = await PersonalAgentSkill.resolve(
      snapshot.id,
      userId,
      snapshot.revision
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

async function assignedSkills(agent) {
  if (!agent?.pinnedSkills)
    return PredefinedAgentSkill.whereIds(agent?.skillIds || []);
  return Promise.all(
    agent.pinnedSkills.map(async (snapshot) => {
      const skill = await PredefinedAgentSkill.getRevision(
        snapshot.id,
        snapshot.revision
      );
      if (!skill)
        throw new Error(`Skill revision unavailable: ${snapshot.name}`);
      return skill;
    })
  );
}

function allowedToolIds(skill) {
  return [
    ...new Set(
      String(skill?.allowedTools || "")
        .split(/\s+/)
        .map((toolId) => toolId.trim())
        .filter(Boolean)
    ),
  ];
}

function canonicalSkillToolId(toolId) {
  return toolId === "rag.search" || toolId === "rag_search"
    ? "knowledge.search"
    : toolId;
}

function visibleSkillText(text, skill, visible = null) {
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
  agent,
  workspace,
  providedSkills = null,
  { visibleToolIds = null, enforceAllowedTools = false, userId = null } = {}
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

module.exports = {
  allowedToolIds,
  availableSkills,
  descriptor,
  resolveActivatedSkillSnapshot,
  resolveAvailableSkill,
  skillCatalogPrompt,
};
