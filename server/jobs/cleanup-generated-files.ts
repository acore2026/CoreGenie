import { errorMessage } from "../utils/errors/message.ts";
import { log, conclude } from "./helpers/index.ts";
import fs from "node:fs";
import path from "node:path";
import prisma from "../utils/prisma/index.ts";
import { generatedFiles as createFilesLib } from "../services/generatedFiles/index.ts";
import { safeJsonParse } from "../utils/http/index.ts";

(async () => {
  try {
    const storageDirectory = await createFilesLib.getOutputDirectory();
    if (!fs.existsSync(storageDirectory)) return;

    const files = fs.readdirSync(storageDirectory);
    if (files.length === 0) return;

    // Get all storage filenames referenced in active (include: true) chats
    const activeFileRefs = await getActiveStorageFilenames();
    const filesToDelete = [];
    for (const filename of files) {
      const fullPath = path.join(storageDirectory, filename);
      const stat = fs.statSync(fullPath);

      // Skip files/folders that don't match our naming pattern and add to deletion list
      if (!filename.match(/^[a-z]+-[a-f0-9-]{36}(\.\w+)?$/i)) {
        filesToDelete.push({ path: fullPath, isDirectory: stat.isDirectory() });
        continue;
      }

      // If file/folder is not referenced in any active chat, add to deletion list
      if (!activeFileRefs.has(filename))
        filesToDelete.push({ path: fullPath, isDirectory: stat.isDirectory() });
    }

    if (filesToDelete.length === 0) return;

    log(`Found ${filesToDelete.length} orphaned files/folders to delete.`);
    let deletedCount = 0;
    let failedCount = 0;
    for (const { path: itemPath, isDirectory } of filesToDelete) {
      try {
        if (isDirectory) fs.rmSync(itemPath, { recursive: true });
        else fs.unlinkSync(itemPath);
        deletedCount++;
      } catch (error) {
        failedCount++;
        log(`Failed to delete ${itemPath}: ${errorMessage(error)}`);
      }
    }

    log(
      `Cleanup complete: deleted ${deletedCount} items, ${failedCount} failures.`
    );
  } catch (error) {
    console.error(error);
    log(`Error during cleanup: ${errorMessage(error)}`);
  } finally {
    conclude();
  }
})();

// A failed database read must abort cleanup before unlinking existing files.
async function getActiveStorageFilenames(batchSize = 50) {
  const referenced = new Set<string>();
  function collect(encoded: string | null) {
    const value = safeJsonParse(encoded);
    if (
      !value ||
      typeof value !== "object" ||
      !("outputs" in value) ||
      !Array.isArray(value.outputs)
    )
      return;
    for (const output of value.outputs) {
      const name = output?.payload?.storageFilename;
      if (typeof name === "string") referenced.add(name);
    }
  }
  let lastId = 0;
  while (true) {
    const chats = await prisma.workspace_chats.findMany({
      where: { include: true, id: { gt: lastId } },
      orderBy: { id: "asc" },
      select: { id: true, response: true },
      take: batchSize,
    });
    for (const chat of chats) collect(chat.response);
    if (chats.length < batchSize) break;
    lastId = chats[chats.length - 1].id;
  }
  lastId = 0;
  while (true) {
    const runs = await prisma.scheduled_job_runs.findMany({
      where: { status: "completed", id: { gt: lastId } },
      orderBy: { id: "asc" },
      select: { id: true, result: true },
      take: batchSize,
    });
    for (const run of runs) collect(run.result);
    if (runs.length < batchSize) break;
    lastId = runs[runs.length - 1].id;
  }
  return referenced;
}
