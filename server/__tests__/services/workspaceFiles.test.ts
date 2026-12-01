import { afterEach, beforeEach, describe, expect, it } from "vitest";

import fs from "fs/promises";
import os from "os";
import path from "path";

const filesystem = (await import("../../services/workspaceFiles/manager.ts"))
  .filesystem;

describe("filesystem workspace scoping", () => {
  let storageRoot: string;
  let previousStorageDir: string | undefined;

  beforeEach(async () => {
    previousStorageDir = process.env.STORAGE_DIR;
    storageRoot = await fs.mkdtemp(path.join(os.tmpdir(), "anythingllm-fs-"));
    process.env.STORAGE_DIR = storageRoot;
  });

  afterEach(async () => {
    if (previousStorageDir === undefined) delete process.env.STORAGE_DIR;
    else process.env.STORAGE_DIR = previousStorageDir;
    await fs.rm(storageRoot, { recursive: true, force: true });
  });

  it("persists files inside one stable workspace directory", async () => {
    const firstInvocation = filesystem.forWorkspace(7);
    const filePath = await firstInvocation.validatePath("result.txt");
    await firstInvocation.writeFileContent(filePath, "persistent");

    const laterInvocation = filesystem.forWorkspace(7);
    const sameFile = await laterInvocation.validatePath("result.txt");
    await expect(laterInvocation.readFileContent(sameFile)).resolves.toBe(
      "persistent"
    );
    expect(sameFile).toContain(
      path.join("anythingllm-fs", "workspaces", "workspace-7")
    );
  });

  it("matches file names without case sensitivity and respects exclusions", async () => {
    const manager = filesystem.forWorkspace(7);
    const root = await manager.validatePath(".");
    await fs.writeFile(path.join(root, "Meeting.TXT"), "");
    await fs.writeFile(path.join(root, "private.txt"), "");
    await expect(
      manager.searchFilesWithGlob(root, "*.txt", { maxResults: 1 })
    ).resolves.toHaveLength(1);
    await expect(
      manager.searchFilesWithGlob(root, "*.txt", {
        excludePatterns: ["private*"],
      })
    ).resolves.toEqual([path.join(root, "Meeting.TXT")]);
  });

  it("prevents another workspace from accessing the file", async () => {
    const workspaceOne = filesystem.forWorkspace(1);
    const workspaceTwo = filesystem.forWorkspace(2);
    const privatePath = await workspaceOne.validatePath("private.txt");
    await workspaceOne.writeFileContent(privatePath, "workspace one");

    await expect(workspaceTwo.validatePath(privatePath)).rejects.toThrow(
      "Access denied"
    );
  });

  it("maps sandbox /workspace paths to the authenticated workspace", async () => {
    const manager = filesystem.forWorkspace(7);
    const relativePath = await manager.validatePath(
      "sources/meeting/catalog.json"
    );
    await manager.writeFileContent(relativePath, '{"count":174}');

    const sandboxPath = await manager.validatePath(
      "/workspace/sources/meeting/catalog.json"
    );
    expect(sandboxPath).toBe(relativePath);
    await expect(manager.readFileContent(sandboxPath)).resolves.toBe(
      '{"count":174}'
    );
  });

  it("rejects traversal through the sandbox workspace alias", async () => {
    const manager = filesystem.forWorkspace(7);
    await expect(
      manager.validatePath("/workspace/../workspace-8/private.txt")
    ).rejects.toThrow("Access denied");
  });

  it("requires authenticated workspace state", () => {
    expect(() => filesystem.forInvocation({})).toThrow(
      "Authenticated workspace is required"
    );
  });

  it("deletes files and directories but never the workspace root", async () => {
    const manager = filesystem.forWorkspace(7);
    const filePath = await manager.validatePath("remove-me.txt");
    await manager.writeFileContent(filePath, "temporary");
    await expect(manager.deletePath("remove-me.txt")).resolves.toMatchObject({
      type: "file",
    });
    await expect(fs.stat(filePath)).rejects.toMatchObject({ code: "ENOENT" });

    const nestedFile = await manager.validatePath("old/nested.txt");
    await fs.mkdir(path.dirname(nestedFile), { recursive: true });
    await manager.writeFileContent(nestedFile, "temporary");
    await expect(
      manager.deletePath("old", { recursive: true })
    ).resolves.toMatchObject({ type: "directory" });

    const targetPath = await manager.validatePath("keep-me.txt");
    await manager.writeFileContent(targetPath, "persistent");
    const linkPath = path.join(path.dirname(targetPath), "remove-link.txt");
    await fs.symlink(targetPath, linkPath);
    await manager.deletePath("remove-link.txt");
    await expect(fs.readFile(targetPath, "utf8")).resolves.toBe("persistent");

    const [workspaceRoot] = manager.getAllowedDirectories();
    await expect(manager.deletePath(workspaceRoot)).rejects.toThrow(
      "workspace root cannot be deleted"
    );
  });
});
