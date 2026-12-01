import path from "node:path";
import slugify from "slugify";
import { randomUUID } from "node:crypto";
import type { predefined_agent_skills } from "@prisma/client";
import prisma from "../utils/prisma/index.ts";
import { errorMessage } from "../utils/errors/message.ts";
import { synchronizeWrites } from "../config-sync/index.ts";
import { safeJsonParse } from "../utils/http/index.ts";
import {
  SKILL_NAME_PATTERN,
  globalRevisionRoot,
  globalSkillsRoot,
  loadPackage,
  packageForEditor,
  parseSkillMarkdown,
  saveGlobalRevision,
  skillMarkdown,
  workspaceSkillNameExists,
} from "../agent-skills/package.ts";
export interface SkillPackageInput {
  skillMd: string;
  provenance?: Record<string, unknown> | null;
  directoryName?: string;
  deletedPaths?: string[];
  files?: { path: string; content?: string; encoding?: string }[];
}
type SavedRevision = Awaited<ReturnType<typeof saveGlobalRevision>> &
  Pick<SkillPackageInput, "provenance">;

function relativePackagePath(skillId: number, sha256: string) {
  return path.join(String(skillId), "revisions", sha256);
}

function normalizedLegacyName(value: string, id: number) {
  const raw = String(value || "")
    .trim()
    .toLowerCase();
  if (SKILL_NAME_PATTERN.test(raw) && raw.length <= 64) return raw;
  const generated = slugify(raw, {
    lower: true,
    strict: true,
    trim: true,
  })
    .replace(/-+/g, "-")
    .slice(0, 54)
    .replace(/-$/, "");
  return `${generated || "legacy-skill"}-${id}`;
}

async function revisionRecord(skillId: number, sha256: string) {
  return prisma.agent_skill_revisions.findUnique({
    where: { skillId_sha256: { skillId: Number(skillId), sha256 } },
  });
}

async function createRevisionRecord(
  skillId: number,
  pkg: SavedRevision,
  createdBy: number | null = null
) {
  return prisma.agent_skill_revisions.upsert({
    where: {
      skillId_sha256: { skillId: Number(skillId), sha256: pkg.sha256 },
    },
    update: {},
    create: {
      id: randomUUID(),
      skillId: Number(skillId),
      sha256: pkg.sha256,
      manifest: JSON.stringify({
        ...pkg.manifest,
        ...(pkg.provenance ? { _source: pkg.provenance } : {}),
      }),
      fileManifest: JSON.stringify(pkg.files),
      packagePath: relativePackagePath(skillId, pkg.sha256),
      createdBy: createdBy ? Number(createdBy) : null,
    },
  });
}

async function ensurePackaged(
  record: predefined_agent_skills | null | undefined
) {
  if (!record) return null;
  if (record.activeRevision) {
    const revision = await revisionRecord(record.id, record.activeRevision);
    if (revision) return record;
  }

  const name = normalizedLegacyName(record.name, record.id);
  const description =
    String(record.description || "").trim() ||
    `Reusable Agent skill migrated from ${record.name || `skill ${record.id}`}.`;
  const markdown = skillMarkdown({
    name,
    description,
    body: record.instructions,
    manifest: {
      metadata: { "legacy-display-name": String(record.name || name) },
    },
  });
  const pkg = await saveGlobalRevision(record.id, { skillMd: markdown });
  await createRevisionRecord(record.id, pkg);
  return prisma.predefined_agent_skills.update({
    where: { id: record.id },
    data: {
      name,
      description,
      instructions: pkg.body,
      activeRevision: pkg.sha256,
      lastUpdatedAt: new Date(),
    },
  });
}

async function hydrate(
  record: predefined_agent_skills | null | undefined,
  { editor = false } = {}
) {
  const packaged = await ensurePackaged(record);
  if (!packaged?.activeRevision) return null;
  const root = globalRevisionRoot(packaged.id, packaged.activeRevision);
  const options = { expectedSha256: packaged.activeRevision };
  const pkg = editor
    ? await packageForEditor(root, options)
    : await loadPackage(root, options);
  return {
    ...packaged,
    scope: "global",
    revision: pkg.sha256,
    skillMd: pkg.source,
    manifest: pkg.manifest,
    instructions: pkg.body,
    files: pkg.files,
    warnings: pkg.warnings,
    errors: pkg.errors,
    valid: pkg.valid,
    root,
  };
}

const PredefinedAgentSkill = {
  getRevision: async function (id: number, sha256: string) {
    if (!/^[a-f0-9]{64}$/.test(String(sha256))) return null;
    const revision = await revisionRecord(id, sha256);
    if (!revision) return null;
    const root = globalRevisionRoot(id, sha256);
    const pkg = await loadPackage(root, { expectedSha256: sha256 });
    if (!pkg.valid || pkg.sha256 !== sha256)
      throw new Error("Skill revision is missing or has been modified.");
    return {
      id: Number(id),
      name: pkg.manifest.name,
      description: pkg.manifest.description,
      scope: "global",
      revision: sha256,
      skillMd: pkg.source,
      manifest: pkg.manifest,
      instructions: pkg.body,
      files: pkg.files,
      warnings: pkg.warnings,
      errors: pkg.errors,
      valid: pkg.valid,
      root,
    };
  },
  all: async function ({ editor = false, includeArchived = false } = {}) {
    try {
      const records = await prisma.predefined_agent_skills.findMany({
        where: includeArchived ? undefined : { archived: false },
        orderBy: [{ name: "asc" }, { id: "asc" }],
      });
      return (
        await Promise.all(records.map((item) => hydrate(item, { editor })))
      ).filter((row) => row !== null);
    } catch (error) {
      console.error(errorMessage(error));
      return [];
    }
  },

  get: async function (
    id: number,
    { editor = false, includeArchived = false } = {}
  ) {
    try {
      const record = await prisma.predefined_agent_skills.findFirst({
        where: {
          id: Number(id),
          ...(includeArchived ? {} : { archived: false }),
        },
      });
      return hydrate(record, { editor });
    } catch (error) {
      console.error(errorMessage(error));
      return null;
    }
  },

  whereIds: async function (
    ids: number[] = [],
    options: { editor?: boolean } = {}
  ) {
    const normalized = [...new Set(ids.map(Number).filter(Number.isInteger))];
    if (!normalized.length) return [];
    try {
      const records = await prisma.predefined_agent_skills.findMany({
        where: { id: { in: normalized }, archived: false },
      });
      const values = await Promise.all(
        normalized.map((id) =>
          hydrate(
            records.find((skill) => skill.id === id),
            options
          )
        )
      );
      return values.filter((row) => row !== null);
    } catch (error) {
      console.error(errorMessage(error));
      return [];
    }
  },

  createPackage: async function (
    input: SkillPackageInput,
    createdBy: number | null = null
  ) {
    let record;
    try {
      const parsed = parseSkillMarkdown(input.skillMd);
      if (!parsed.valid || !parsed.manifest)
        return { skill: null, error: parsed.errors.join(" ") };
      if (await workspaceSkillNameExists(parsed.manifest.name))
        return {
          skill: null,
          error: "A workspace skill with this name already exists.",
        };
      const existing = await prisma.predefined_agent_skills.findFirst({
        where: { name: parsed.manifest.name, archived: false },
      });
      if (existing)
        return {
          skill: null,
          error: "A global skill with this name already exists.",
        };
      record = await prisma.predefined_agent_skills.create({
        data: {
          name: parsed.manifest.name,
          description: parsed.manifest.description,
          instructions: parsed.body,
        },
      });
      const pkg = await saveGlobalRevision(record.id, input);
      await createRevisionRecord(
        record.id,
        { ...pkg, provenance: input.provenance || null },
        createdBy
      );
      const updated = await prisma.predefined_agent_skills.update({
        where: { id: record.id },
        data: { activeRevision: pkg.sha256 },
      });
      return { skill: await hydrate(updated, { editor: true }), error: null };
    } catch (error) {
      if (record)
        await prisma.predefined_agent_skills
          .delete({ where: { id: record.id } })
          .catch(() => null);
      return { skill: null, error: errorMessage(error) };
    }
  },

  updatePackage: async function (
    id: number,
    input: SkillPackageInput,
    createdBy: number | null = null
  ) {
    try {
      const current = await this.get(id);
      if (!current) return { skill: null, error: "Skill not found." };
      const parsed = parseSkillMarkdown(input.skillMd);
      if (!parsed.valid || !parsed.manifest)
        return { skill: null, error: parsed.errors.join(" ") };
      if (
        parsed.manifest.name !== current.name &&
        (await workspaceSkillNameExists(parsed.manifest.name))
      )
        return {
          skill: null,
          error: "A workspace skill with this name already exists.",
        };
      const collision = await prisma.predefined_agent_skills.findFirst({
        where: {
          name: parsed.manifest.name,
          archived: false,
          NOT: { id: Number(id) },
        },
      });
      if (collision)
        return {
          skill: null,
          error: "A global skill with this name already exists.",
        };
      const pkg = await saveGlobalRevision(id, input, current.root);
      await createRevisionRecord(
        id,
        { ...pkg, provenance: input.provenance || null },
        createdBy
      );
      const updated = await prisma.predefined_agent_skills.update({
        where: { id: Number(id) },
        data: {
          name: parsed.manifest.name,
          description: parsed.manifest.description,
          instructions: parsed.body,
          activeRevision: pkg.sha256,
          lastUpdatedAt: new Date(),
        },
      });
      return { skill: await hydrate(updated, { editor: true }), error: null };
    } catch (error) {
      return { skill: null, error: errorMessage(error) };
    }
  },

  create: async function ({
    name,
    description = "",
    instructions,
  }: {
    name: string;
    description?: string;
    instructions: string;
  }) {
    const markdown = skillMarkdown({ name, description, body: instructions });
    return (await this.createPackage({ skillMd: markdown })).skill;
  },

  update: async function (
    id: number,
    data: Partial<
      Pick<predefined_agent_skills, "name" | "description" | "instructions">
    > = {}
  ) {
    const current = await this.get(id, { editor: true });
    if (!current) return null;
    const markdown = skillMarkdown({
      name: data.name || current.name,
      description: data.description || current.description,
      body: data.instructions ?? current.instructions,
      manifest: current.manifest,
    });
    return (await this.updatePackage(id, { skillMd: markdown })).skill;
  },

  delete: async function (id: number) {
    try {
      await prisma.predefined_agent_skills.update({
        where: { id: Number(id) },
        data: { archived: true, lastUpdatedAt: new Date() },
      });
      return true;
    } catch (error) {
      console.error(errorMessage(error));
      return false;
    }
  },

  activeRoot: async function (id: number) {
    const skill = await this.get(id);
    return skill?.root || null;
  },

  revisions: async function (id: number) {
    try {
      const records = await prisma.agent_skill_revisions.findMany({
        where: { skillId: Number(id) },
        orderBy: { createdAt: "desc" },
      });
      return records.map((record) => ({
        ...record,
        manifest: safeJsonParse(record.manifest, {}),
        fileManifest: safeJsonParse(record.fileManifest, []),
        activeRoot: path.join(globalSkillsRoot(), record.packagePath),
      }));
    } catch (error) {
      console.error(errorMessage(error));
      return [];
    }
  },
};

synchronizeWrites(PredefinedAgentSkill, [
  "createPackage",
  "updatePackage",
  "delete",
]);

export { PredefinedAgentSkill, normalizedLegacyName };
