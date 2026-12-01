import path from "node:path";

const codeRoot = path.dirname(import.meta.dirname);
export const serverRoot =
  path.basename(codeRoot) === "dist" ? path.dirname(codeRoot) : codeRoot;

export function configuredStorageDir() {
  const directory = process.env.STORAGE_DIR;
  if (directory === undefined) throw new Error("STORAGE_DIR is required.");
  return directory;
}
