import path from "node:path";
import { serverRoot, configuredStorageDir } from "../../utils/paths.mts";
import fs from "node:fs";
import { parentPort } from "node:worker_threads";
const documentsPath =
  process.env.NODE_ENV === "development"
    ? path.resolve(serverRoot, "storage/documents")
    : path.resolve(configuredStorageDir(), "documents");

function log(stringContent = "") {
  if (parentPort)
    parentPort.postMessage(`\x1b[33m[${process.pid}]\x1b[0m: ${stringContent}`); // running as worker
  else if (process.send)
    process.send(
      `\x1b[33m[${process.ppid}:${process.pid}]\x1b[0m: ${stringContent}`
    ); // running as child_process
}

function conclude() {
  if (parentPort) parentPort.postMessage("done");
  else process.exit(0);
}

function updateSourceDocument(docPath: string, jsonContent: unknown = {}) {
  const destinationFilePath = path.resolve(documentsPath, docPath);
  fs.writeFileSync(destinationFilePath, JSON.stringify(jsonContent, null, 4), {
    encoding: "utf-8",
  });
}

export { log, conclude, updateSourceDocument };
