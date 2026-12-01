type ResolvedSkill = NonNullable<
  Awaited<ReturnType<typeof resolveActivatedSkillSnapshot>>
>;
export interface ActivatedSkill {
  name: string;
  id?: number | null;
  scope?: string;
  revision?: string | null;
  key?: string;
  skillRoot?: string;
  description?: string;
  allowedTools?: string;
  instructions?: string;
  files?: { path: string; size?: number; text?: boolean }[];
}
import { resolveActivatedSkillSnapshot } from "../agent-skills/registry.ts";
import { runtimeInstructions } from "../tools/skills.ts";

function activatedSkillSnapshot(skill: ActivatedSkill) {
  return {
    id: skill.id ?? null,
    key: skill.key || `${skill.scope || "global"}:${skill.name}`,
    name: skill.name,
    scope: skill.scope || "global",
    revision: skill.revision || null,
    skillRoot: `skill://${skill.name}`,
    description: skill.description || "",
    allowedTools: skill.allowedTools || "",
    instructions: skill.instructions || "",
    files: (skill.files || []).map(({ path, size, text }) => ({
      path,
      size,
      text,
    })),
  };
}

function mergeActivatedSkills<T extends { name: string }>(
  current: T[] = [],
  updates: T[] = []
) {
  const merged = new Map(current.map((skill) => [skill.name, skill]));
  for (const skill of updates || []) {
    if (skill?.name) merged.set(skill.name, skill);
  }
  return [...merged.values()];
}

function activatedSkillsPrompt(
  skills: ActivatedSkill[] = [],
  visibleToolIds: Iterable<string> | null = null
) {
  if (!skills.length) return "";
  const blocks = skills.map((skill) => {
    const files = (skill.files || []).map((file) => file.path).filter(Boolean);
    return `<activated_agent_skill name="${skill.name}" scope="${skill.scope}" revision="${skill.revision || "unknown"}" root="${skill.skillRoot || `skill://${skill.name}`}">
${runtimeInstructions(skill, visibleToolIds)}

Packaged files:
${files.length ? files.map((file) => `- ${file}`).join("\n") : "- none"}
</activated_agent_skill>`;
  });
  return `<activated_agent_skills>
${blocks.join("\n")}
</activated_agent_skills>
These Skills were activated before planning. Follow their instructions, but do not activate them again.`;
}

function skillRevisionChangedError(skill: { name: string }) {
  const error = new Error(
    `Skill "${skill.name}" changed after it was activated. Start a new run so planning and execution use the same revision.`
  );
  return Object.assign(error, {
    code: "ACTIVATED_SKILL_REVISION_CHANGED",
    retryable: false,
  });
}

async function restoreActivatedSkills(
  skills: ActivatedSkill[] = [],
  workspace: { id: number } | null,
  target:
    | Map<string, ResolvedSkill>
    | { activatedSkills?: Map<string, ResolvedSkill> },
  userId: number | null = null
) {
  const scope =
    target instanceof Map
      ? target
      : target.activatedSkills || (target.activatedSkills = new Map());
  const restored = [];
  for (const snapshot of skills || []) {
    const current = await resolveActivatedSkillSnapshot(
      { ...snapshot, scope: snapshot.scope || "global" },
      workspace,
      userId
    );
    if (!current || current.revision !== snapshot.revision)
      throw skillRevisionChangedError(snapshot);
    scope.set(current.name, current);
    restored.push(current);
  }
  return restored;
}

export {
  activatedSkillSnapshot,
  activatedSkillsPrompt,
  mergeActivatedSkills,
  restoreActivatedSkills,
  skillRevisionChangedError,
};
