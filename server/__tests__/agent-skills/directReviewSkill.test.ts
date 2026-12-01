import { describe, expect, it } from "vitest";

import path from "path";
import { loadPackage } from "../../agent-skills/package.ts";

describe("3gpp-review-direct repository Skill", () => {
  it("keeps the continuous mode without a duplicate extraction helper", async () => {
    const root = path.join(
      import.meta.dirname,
      "../../../agent-config/skills/3gpp-review-direct"
    );
    const pkg = await loadPackage(root, {
      directoryName: "3gpp-review-direct",
    });

    expect(pkg.valid).toBe(true);
    expect(pkg.errors).toEqual([]);
    expect(pkg.manifest.name).toBe("3gpp-review-direct");
    expect(pkg.manifest.allowedTools).not.toContain("knowledge.publish");
    expect(pkg.body).toContain("one continuous Agent conversation");
    expect(pkg.body).toContain("Do not delegate batches");
    expect(pkg.files.map((file) => file.path)).toEqual(["SKILL.md"]);
  });
});
