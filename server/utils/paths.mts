import path from "node:path";

export const serverCodeRoot = path.dirname(import.meta.dirname);
export const serverRoot =
  path.basename(serverCodeRoot) === "dist"
    ? path.dirname(serverCodeRoot)
    : serverCodeRoot;

export function configuredStorageDir() {
  const directory = process.env.STORAGE_DIR;
  if (directory === undefined) throw new Error("STORAGE_DIR is required.");
  return directory;
}
