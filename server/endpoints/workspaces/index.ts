import type { Router } from "express";
import { workspaceParsedFilesEndpoints } from "../workspacesParsedFiles.js";
import { registerWorkspaceCrudEndpoints } from "./crud.ts";
import { registerWorkspaceDocumentEndpoints } from "./documents.ts";
import { registerWorkspaceChatEndpoints } from "./chats.ts";
import { registerWorkspaceAssetEndpoints } from "./assets.ts";

function workspaceEndpoints(app: Router): void {
  if (!app) return;
  const responseCache = new Map();

  registerWorkspaceCrudEndpoints(app);
  registerWorkspaceDocumentEndpoints(app);
  registerWorkspaceChatEndpoints(app);
  registerWorkspaceAssetEndpoints(app, responseCache);

  // Parsed Files in separate endpoint just to keep the workspace endpoints clean
  workspaceParsedFilesEndpoints(app);
}

export { workspaceEndpoints };
