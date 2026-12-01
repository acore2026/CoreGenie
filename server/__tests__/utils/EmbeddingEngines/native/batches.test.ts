import { afterEach, beforeEach, describe, expect, it } from "vitest";

import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
const { NativeEmbedder } =
  await import("../../../../utils/EmbeddingEngines/native/index.ts");

describe("native embedding batches", () => {
  let root: string, previousStorage: string | undefined, embedder;
  beforeEach(async () => {
    previousStorage = process.env.STORAGE_DIR;
    process.env.STORAGE_DIR = root = await fs.mkdtemp(
      path.join(os.tmpdir(), "embedding-batches-")
    );
    embedder = new NativeEmbedder();
    embedder.maxConcurrentChunks = 1;
  });
  afterEach(async () => {
    if (previousStorage === undefined) delete process.env.STORAGE_DIR;
    else process.env.STORAGE_DIR = previousStorage;
    await fs.rm(root, { recursive: true, force: true });
  });
  it("keeps vector order across empty batches and releases its temporary file", async () => {
    embedder.embedderClient =
      async () =>
      async ([value]) => ({
        dims: [value ? 1 : 0],
        tolist: () => [[Number(value)]],
      });
    expect(await embedder.embedChunks(["1", "", "2", ""])).toEqual([[1], [2]]);
    expect(await fs.readdir(path.join(root, "tmp"))).toEqual([]);
  });
  it("releases the temporary file after inference fails", async () => {
    embedder.embedderClient = async () => async () => {
      throw new Error("inference failed");
    };
    await expect(embedder.embedChunks(["x"])).rejects.toThrow(
      "inference failed"
    );
    expect(await fs.readdir(path.join(root, "tmp"))).toEqual([]);
  });
});
