import { errorMessage } from "../utils/errors/message.ts";
import fs from "node:fs";
import path from "node:path";
import slugify from "slugify";
import { log, conclude } from "./helpers/index.ts";
import prisma from "../utils/prisma/index.ts";
import { directUploadsPath } from "../utils/files/index.ts";

(async () => {
  try {
    const filesToDelete = [];
    const rows = await prisma.workspace_parsed_files.findMany({
      select: { filename: true },
    });
    const knownFiles = new Set(rows.map((row) => slugify(row.filename)));

    if (!fs.existsSync(directUploadsPath))
      return log("No direct uploads path found - exiting.");
    const filesInDirectUploadsPath = fs.readdirSync(directUploadsPath);
    if (filesInDirectUploadsPath.length === 0) return;

    for (let i = 0; i < filesInDirectUploadsPath.length; i++) {
      const file = filesInDirectUploadsPath[i];
      if (knownFiles.has(file)) continue;
      filesToDelete.push(path.resolve(directUploadsPath, file));
    }

    if (filesToDelete.length === 0) return; // No orphaned files to delete
    log(`Found ${filesToDelete.length} orphaned files to delete`);
    let deleted = 0;
    for (const filename of filesToDelete) {
      try {
        await fs.promises.rm(filename, { recursive: true, force: true });
        deleted++;
      } catch (error) {
        log(`Failed to delete ${filename}: ${errorMessage(error)}`);
      }
    }
    log(`Deleted ${deleted} orphaned files`);
  } catch (e) {
    console.error(e);
    log(`errored with ${errorMessage(e)}`);
  } finally {
    conclude();
  }
})();
