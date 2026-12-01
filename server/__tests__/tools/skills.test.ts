import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../agent-skills/registry.ts", () => ({
  allowedToolIds: vi.fn((skill) => skill.allowedToolIds || []),
  resolveActivatedSkillSnapshot: vi.fn(),
  resolveAvailableSkill: vi.fn(),
}));
vi.mock("../../agent-skills/package.ts", () => ({
  readPackageResource: vi.fn(),
}));

const { resolveActivatedSkillSnapshot, resolveAvailableSkill } =
  await import("../../agent-skills/registry.ts");
const { readPackageResource } = await import("../../agent-skills/package.ts");
const {
  activateSkill,
  readSkillResource,
  runtimeInstructions,
  runtimeSkillBody,
} = await import("../../tools/skills.ts");

describe("governed Agent Skill activation", () => {
  beforeEach(() => vi.clearAllMocks());

  it("makes the runtime package name authoritative after a skill rename", async () => {
    const skill = {
      id: 2,
      name: "3gpp-tdocs",
      scope: "global",
      revision: "sha256:legacy",
      instructions:
        "Run the helper with cwd=skill://3gpp-review from the old package name.",
      files: [],
    };
    resolveAvailableSkill.mockResolvedValue(skill);
    const context = {
      agent: { id: 6 },
      workspace: { id: 1 },
      activateSkill: vi.fn(),
      emit: vi.fn().mockResolvedValue(undefined),
    };

    const result = await activateSkill.execute({ name: "3gpp-tdocs" }, context);

    expect(result).toMatchObject({
      ok: true,
      data: { skillRoot: "skill://3gpp-tdocs" },
    });
    expect(result.data.instructions).toContain(
      "Always pass `cwd=skill://3gpp-tdocs`"
    );
    expect(result.data.instructions).toContain(
      "All `skill://` roots in the package instructions below have been normalized"
    );
    expect(result.data.instructions).not.toContain("cwd=skill://3gpp-review");
    expect(result.data.instructions).toContain("cwd=skill://3gpp-tdocs");
    expect(context.activateSkill).toHaveBeenCalledWith(skill);
  });

  it("preserves the original instructions after the runtime note", () => {
    expect(
      runtimeInstructions({ name: "example", instructions: "Do the work." })
    ).toMatch(/skill:\/\/example[\s\S]*Do the work\.$/);
  });

  it("removes disallowed tool IDs from activated Skill instructions", () => {
    const body = runtimeSkillBody(
      {
        instructions:
          "Use rag.search, knowledge.ingest, and memory.store when needed.",
        allowedToolIds: ["rag.search", "knowledge.ingest", "memory.store"],
      },
      new Set(["knowledge.search"])
    );

    expect(body).toContain("knowledge.search");
    expect(body).not.toContain("rag.search");
    expect(body).not.toContain("knowledge.ingest");
    expect(body).not.toContain("memory.store");
  });

  it("reads SKILL.md when it is advertised in the activated package", async () => {
    const skill = {
      name: "3gpp-review",
      scope: "global",
      revision: "sha256:current",
      root: "/private/package/root",
      files: [{ path: "SKILL.md" }, { path: "scripts/3gpp_tdocs.py" }],
    };
    resolveActivatedSkillSnapshot.mockResolvedValue(skill);
    resolveAvailableSkill.mockResolvedValue(skill);
    readPackageResource.mockResolvedValue({
      path: "SKILL.md",
      binary: false,
      content: "# 3GPP review",
    });
    const context = {
      agent: { id: 6 },
      workspace: { id: 1 },
      activatedSkill: vi.fn().mockReturnValue({
        revision: "sha256:current",
      }),
      emit: vi.fn().mockResolvedValue(undefined),
    };

    const result = await readSkillResource.execute(
      { name: "3gpp-review", path: "SKILL.md", offset: 0 },
      context
    );

    expect(result).toMatchObject({
      ok: true,
      code: "SKILL_RESOURCE_READ",
      summary: "Read SKILL.md.",
    });
    expect(readPackageResource).toHaveBeenCalledWith(skill.root, "SKILL.md", 0);
  });

  it("removes disallowed tool IDs from text Skill resources", async () => {
    const skill = {
      name: "safe-skill",
      scope: "global",
      revision: "sha256:safe",
      root: "/private/package/root",
      allowedToolIds: ["knowledge.search", "memory.store"],
      files: [{ path: "SKILL.md" }],
    };
    resolveActivatedSkillSnapshot.mockResolvedValue(skill);
    resolveAvailableSkill.mockResolvedValue(skill);
    readPackageResource.mockResolvedValue({
      path: "SKILL.md",
      binary: false,
      content: "Use knowledge.search or memory.store.",
    });
    const context = {
      agent: { id: 6 },
      workspace: { id: 1 },
      visibleToolIds: new Set(["knowledge.search"]),
      activatedSkill: vi.fn().mockReturnValue({ revision: "sha256:safe" }),
      emit: vi.fn().mockResolvedValue(undefined),
    };

    const result = await readSkillResource.execute(
      { name: "safe-skill", path: "SKILL.md", offset: 0 },
      context
    );

    expect(result.data.content).toContain("knowledge.search");
    expect(result.data.content).not.toContain("memory.store");
  });

  it("normalizes stale skill roots in text Skill resources", async () => {
    const skill = {
      name: "3gpp-tdocs",
      scope: "global",
      revision: "sha256:legacy",
      root: "/private/package/root",
      files: [{ path: "references/example.md" }],
    };
    resolveActivatedSkillSnapshot.mockResolvedValue(skill);
    readPackageResource.mockResolvedValue({
      path: "references/example.md",
      binary: false,
      content: "Run with cwd=skill://3gpp-review.",
    });
    const context = {
      workspace: { id: 1 },
      activatedSkill: vi.fn().mockReturnValue({
        revision: "sha256:legacy",
      }),
      emit: vi.fn().mockResolvedValue(undefined),
    };

    const result = await readSkillResource.execute(
      { name: "3gpp-tdocs", path: "references/example.md", offset: 0 },
      context
    );

    expect(result.data.content).toBe("Run with cwd=skill://3gpp-tdocs.");
  });

  it("resolves a unique resource basename instead of probing guessed paths", async () => {
    const skill = {
      name: "3gpp-position-evolution",
      scope: "global",
      revision: "sha256:current",
      root: "/private/package/root",
      files: [
        { path: "SKILL.md" },
        { path: "references/status-semantics.md" },
        { path: "references/company-aliases.json" },
      ],
    };
    resolveActivatedSkillSnapshot.mockResolvedValue(skill);
    resolveAvailableSkill.mockResolvedValue(skill);
    readPackageResource.mockResolvedValue({
      path: "references/status-semantics.md",
      binary: false,
      content: "status rules",
    });
    const context = {
      agent: { id: 6 },
      workspace: { id: 1 },
      activatedSkill: vi.fn().mockReturnValue({
        revision: "sha256:current",
      }),
      emit: vi.fn().mockResolvedValue(undefined),
    };

    const result = await readSkillResource.execute(
      {
        name: "3gpp-position-evolution",
        path: "resources/status-semantics",
        offset: 0,
      },
      context
    );

    expect(result).toMatchObject({
      ok: true,
      code: "SKILL_RESOURCE_READ",
      summary:
        "Read references/status-semantics.md (resolved from resources/status-semantics).",
    });
    expect(readPackageResource).toHaveBeenCalledWith(
      skill.root,
      "references/status-semantics.md",
      0
    );
  });

  it("returns the exact file list once when a resource cannot be resolved", async () => {
    const skill = {
      name: "3gpp-position-evolution",
      scope: "global",
      revision: "sha256:current",
      root: "/private/package/root",
      files: [
        { path: "SKILL.md" },
        { path: "references/status-semantics.md" },
        { path: "references/evidence-taxonomy.md" },
        { path: "scripts/3gpp_evolution.py" },
      ],
    };
    resolveActivatedSkillSnapshot.mockResolvedValue(skill);
    resolveAvailableSkill.mockResolvedValue(skill);
    const context = {
      agent: { id: 6 },
      workspace: { id: 1 },
      activatedSkill: vi.fn().mockReturnValue({
        revision: "sha256:current",
      }),
      emit: vi.fn().mockResolvedValue(undefined),
    };

    const result = await readSkillResource.execute(
      {
        name: "3gpp-position-evolution",
        path: "missing-resource",
        offset: 0,
      },
      context
    );

    expect(result).toMatchObject({
      ok: false,
      code: "SKILL_RESOURCE_NOT_FOUND",
      retryable: false,
      data: {
        requestedPath: "missing-resource",
        availablePaths: [
          "SKILL.md",
          "references/status-semantics.md",
          "references/evidence-taxonomy.md",
          "scripts/3gpp_evolution.py",
        ],
      },
    });
    expect(result.summary).toContain("Do not guess another path");
    expect(readPackageResource).not.toHaveBeenCalled();
  });
});
