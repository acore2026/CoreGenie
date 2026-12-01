import { serverRoot } from "../paths.mts";
import path from "node:path";
import fs from "node:fs";
import mimeTypes from "mime";
import { User } from "../../models/user.ts";
import { normalizePath, isWithin } from "./index.ts";
import { Workspace } from "../../models/workspace.ts";

function fetchPfp(pfpPath: string) {
  if (!fs.existsSync(pfpPath)) {
    return {
      found: false as const,
      buffer: null,
      size: 0,
      mime: "none/none",
    };
  }

  const mime = mimeTypes.getType(pfpPath);
  const buffer = fs.readFileSync(pfpPath);
  return {
    found: true as const,
    buffer,
    size: buffer.length,
    mime,
  };
}

async function determinePfpFilepath(id: number) {
  const numberId = Number(id);
  const user = await User.get({ id: numberId });
  const pfpFilename = user?.pfpFilename || null;
  if (!pfpFilename) return null;

  const basePath = process.env.STORAGE_DIR
    ? path.join(process.env.STORAGE_DIR, "assets/pfp")
    : path.join(serverRoot, "storage/assets/pfp");
  const pfpFilepath = path.join(basePath, normalizePath(pfpFilename));

  if (!isWithin(path.resolve(basePath), path.resolve(pfpFilepath))) return null;
  if (!fs.existsSync(pfpFilepath)) return null;
  return pfpFilepath;
}

async function determineWorkspacePfpFilepath(slug: string) {
  const workspace = await Workspace.get({ slug });
  const pfpFilename = workspace?.pfpFilename || null;
  if (!pfpFilename) return null;

  const basePath = process.env.STORAGE_DIR
    ? path.join(process.env.STORAGE_DIR, "assets/pfp")
    : path.join(serverRoot, "storage/assets/pfp");
  const pfpFilepath = path.join(basePath, normalizePath(pfpFilename));

  if (!isWithin(path.resolve(basePath), path.resolve(pfpFilepath))) return null;
  if (!fs.existsSync(pfpFilepath)) return null;
  return pfpFilepath;
}

export { fetchPfp, determinePfpFilepath, determineWorkspacePfpFilepath };
