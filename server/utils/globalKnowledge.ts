import { serverRoot, configuredStorageDir } from "./paths.mts";
import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID as uuidv4 } from "node:crypto";

const GLOBAL_KNOWLEDGE_NAMESPACE = "anythingllm-global-knowledge";
const TEXT_DOWNLOAD_EXTENSIONS = new Set([
  ".csv",
  ".html",
  ".json",
  ".md",
  ".txt",
  ".xml",
]);

function sourceRoot() {
  return process.env.NODE_ENV === "development"
    ? path.resolve(serverRoot, "storage/global-knowledge")
    : path.resolve(configuredStorageDir(), "global-knowledge");
}

function sourcePath(storageName: string | undefined, root = sourceRoot()) {
  if (!storageName || path.basename(storageName) !== storageName) return null;
  const resolvedRoot = path.resolve(root);
  const resolved = path.resolve(resolvedRoot, storageName);
  return resolved.startsWith(`${resolvedRoot}${path.sep}`) ? resolved : null;
}

async function preserveGlobalKnowledgeSource(
  uploadedPath: string,
  originalName: string,
  root = sourceRoot()
) {
  const safeOriginalName = path.basename(String(originalName || "document"));
  const extension = path.extname(safeOriginalName).slice(0, 20);
  const storageName = `${uuidv4()}${extension}`;
  const destination = sourcePath(storageName, root);
  if (!destination) throw new Error("Invalid global knowledge filename.");
  await fs.mkdir(root, { recursive: true });
  await fs.copyFile(uploadedPath, destination);
  return { storageName, originalName: safeOriginalName };
}

async function removeGlobalKnowledgeSource(
  storageName: string,
  root = sourceRoot()
) {
  const target = sourcePath(storageName, root);
  if (!target) return false;
  await fs.unlink(target).catch((error) => {
    if (error.code !== "ENOENT") throw error;
  });
  return true;
}

function fallbackDownloadName(title: unknown) {
  const safeTitle = path.basename(String(title || "document"));
  const extension = path.extname(safeTitle).toLowerCase();
  if (TEXT_DOWNLOAD_EXTENSIONS.has(extension)) return safeTitle;
  const base = path.basename(safeTitle, extension) || "document";
  return `${base}.txt`;
}

async function getGlobalKnowledgeDownload(
  document: { metadata: string | null; filename: string; docpath: string },
  {
    root = sourceRoot(),
    readDocument,
  }: {
    root?: string;
    readDocument?: (path: string) => Promise<{ pageContent?: string } | null>;
  } = {}
) {
  let metadata: {
    sourceFile?: { storageName: string; originalName?: string };
    title?: string;
  } = {};
  try {
    metadata = JSON.parse(document?.metadata || "{}");
  } catch {}

  const storedSource = sourcePath(metadata.sourceFile?.storageName, root);
  if (storedSource) {
    try {
      await fs.access(storedSource);
      return {
        kind: "file" as const,
        path: storedSource,
        filename:
          path.basename(metadata.sourceFile?.originalName || "") ||
          fallbackDownloadName(metadata.title || document.filename),
      };
    } catch {}
  }

  const loadDocument =
    readDocument || (await import("./files/index.ts")).fileData;
  const parsed = await loadDocument(document?.docpath);
  if (typeof parsed?.pageContent !== "string") return null;
  return {
    kind: "text" as const,
    content: parsed.pageContent,
    filename: fallbackDownloadName(metadata.title || document.filename),
  };
}

export {
  GLOBAL_KNOWLEDGE_NAMESPACE,
  fallbackDownloadName,
  getGlobalKnowledgeDownload,
  preserveGlobalKnowledgeSource,
  removeGlobalKnowledgeSource,
  sourcePath,
};
