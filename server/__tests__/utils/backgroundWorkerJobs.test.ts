import { expect, test } from "vitest";

import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { once } from "node:events";
const Bree = (await import("@mintplex-labs/bree")).default;
const { BackgroundService } =
  await import("../../utils/BackgroundWorkers/index.ts");

test("Bree resolves the generated-file cleanup job and runs it in a child process", async () => {
  const service = new BackgroundService();
  const storage = await fs.mkdtemp(path.join(os.tmpdir(), "coregenie-jobs-"));
  const previous = process.env.STORAGE_DIR;
  const name = "cleanup-generated-files";
  const bree = new Bree({
    root: service.jobsRoot,
    defaultExtension: service.jobExtension,
    acceptedExtensions: [`.${service.jobExtension}`],
    jobs: [name],
    logger: false,
    runJobsAs: "process",
  });
  try {
    process.env.STORAGE_DIR = storage;
    await bree.run(name);
    const child = bree.workers.get(name);
    expect(await once(child, "exit")).toEqual([0, null]);
    expect(
      (await fs.stat(path.join(storage, "generated-files"))).isDirectory()
    ).toBe(true);
  } finally {
    if (previous === undefined) delete process.env.STORAGE_DIR;
    else process.env.STORAGE_DIR = previous;
    await bree.stop();
    await fs.rm(storage, { recursive: true, force: true });
  }
}, 20000);
