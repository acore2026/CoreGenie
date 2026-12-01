import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../models/predefinedAgentSkill.ts", () => ({
  PredefinedAgentSkill: {
    getRevision: vi.fn(),
    whereIds: vi.fn(),
    all: vi.fn(),
  },
}));
const { PredefinedAgentSkill } =
  await import("../../models/predefinedAgentSkill.ts");
const {
  availableSkills,
  resolveAvailableSkill,
  resolveActivatedSkillSnapshot,
} = await import("../../agent-skills/registry.ts");

describe("pinned global Skill revisions", () => {
  const previous = {
    id: 1,
    name: "sample",
    manifest: { name: "sample", description: "Old skill" },
    revision: "old-revision",
    instructions: "old instructions",
    valid: true,
    files: [],
  };
  beforeEach(() => {
    vi.clearAllMocks();
    PredefinedAgentSkill.getRevision.mockResolvedValue(previous);
    PredefinedAgentSkill.whereIds.mockResolvedValue([
      { ...previous, revision: "new-revision" },
    ]);
  });
  it("keeps the initial catalog and activation on the run's recorded revision", async () => {
    const agent = {
      skillIds: [1],
      pinnedSkills: [{ id: 1, name: "sample", revision: "old-revision" }],
    };
    expect((await availableSkills(agent, null))[0].revision).toBe(
      "old-revision"
    );
    expect((await resolveAvailableSkill(agent, null, "sample")).revision).toBe(
      "old-revision"
    );
    expect(PredefinedAgentSkill.whereIds).not.toHaveBeenCalled();
  });
  it("restores a historical revision even if the active skill has changed", async () => {
    expect(
      (
        await resolveActivatedSkillSnapshot(
          { id: 1, name: "sample", scope: "global", revision: "old-revision" },
          null
        )
      ).revision
    ).toBe("old-revision");
    expect(PredefinedAgentSkill.getRevision).toHaveBeenCalledWith(
      1,
      "old-revision"
    );
  });
  it("fails explicitly when historical package data is unavailable", async () => {
    PredefinedAgentSkill.getRevision.mockResolvedValue(null);
    await expect(
      availableSkills(
        { pinnedSkills: [{ id: 1, name: "sample", revision: "missing" }] },
        null
      )
    ).rejects.toThrow("Skill revision unavailable");
  });
  it("uses current revisions when listing configuration outside a run", async () => {
    expect((await availableSkills({ skillIds: [1] }, null))[0].revision).toBe(
      "new-revision"
    );
  });
});
