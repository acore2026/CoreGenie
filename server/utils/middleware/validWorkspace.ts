import type { Request, Response, NextFunction } from "express";
import { Workspace } from "../../models/workspace.ts";
import { WorkspaceThread } from "../../models/workspaceThread.ts";
import { userFromSession, multiUserMode } from "../http/index.ts";
import { canCollaborateOnThread } from "../workspaceCollaboration.ts";
import { canViewThread } from "../../models/threadLifecycle.ts";

// Will pre-validate and set the workspace for a request if the slug is provided in the URL path.
async function validWorkspaceSlug(
  request: Request,
  response: Response,
  next: NextFunction
) {
  const { slug } = request.params;
  const user = await userFromSession(request, response);
  const workspace = multiUserMode(response)
    ? await Workspace.getAccessibleWithUser(user, { slug })
    : await Workspace.get({ slug });

  if (!workspace) {
    response.status(404).send("Workspace does not exist.");
    return;
  }

  if (
    multiUserMode(response) &&
    ("viewerAccess" in workspace ? workspace.viewerAccess : undefined) ===
      "public_readonly" &&
    !readonlyWorkspaceRequestAllowed(request)
  ) {
    response.status(403).json({
      error: "该工作区当前为只读公开，只有正式成员可以执行此操作。",
    });
    return;
  }

  response.locals.workspace = workspace;
  response.locals.workspaceAccess =
    ("viewerAccess" in workspace ? workspace.viewerAccess : undefined) ||
    (multiUserMode(response) ? "member" : "manager");
  next();
}

// Will pre-validate and set the workspace AND a thread for a request if the slugs are provided in the URL path.
async function validWorkspaceAndThreadSlug(
  request: Request,
  response: Response,
  next: NextFunction
) {
  const { slug, threadSlug } = request.params;
  const user = await userFromSession(request, response);
  const workspace = multiUserMode(response)
    ? await Workspace.getAccessibleWithUser(user, { slug })
    : await Workspace.get({ slug });

  if (!workspace) {
    response.status(404).send("Workspace does not exist.");
    return;
  }

  if (
    multiUserMode(response) &&
    ("viewerAccess" in workspace ? workspace.viewerAccess : undefined) ===
      "public_readonly" &&
    !readonlyWorkspaceRequestAllowed(request)
  ) {
    response.status(403).json({
      error: "该工作区当前为只读公开，只有正式成员可以执行此操作。",
    });
    return;
  }

  const thread = await WorkspaceThread.get({
    slug: threadSlug,
    workspace_id: workspace.id,
  });
  if (
    !thread ||
    (multiUserMode(response) && !canViewThread(thread, user?.id ?? null))
  ) {
    response.status(404).send("Workspace thread does not exist.");
    return;
  }

  response.locals.workspace = workspace;
  response.locals.workspaceAccess =
    ("viewerAccess" in workspace ? workspace.viewerAccess : undefined) ||
    (multiUserMode(response) ? "member" : "manager");
  response.locals.thread = thread;
  next();
}

function readonlyWorkspaceRequestAllowed(request: Request) {
  if (request.method !== "GET") return false;
  const path = String(request.path || request.originalUrl || "");
  return (
    /\/workspace\/[^/]+\/pfp\/?$/.test(path) ||
    /\/workspace\/[^/]+\/threads\/?$/.test(path) ||
    /\/workspace\/[^/]+\/thread\/[^/]+\/chats\/?$/.test(path) ||
    /\/workspace\/[^/]+\/thread\/[^/]+\/agent-runs\/active\/?$/.test(path)
  );
}

function requireWorkspaceParticipant(
  _request: Request,
  response: Response,
  next: NextFunction
) {
  if (response.locals.workspaceAccess === "public_readonly")
    return response.status(403).json({
      error: "只有工作区成员可以查看和管理计划任务。",
    });
  next();
}

async function canManageWorkspaceThread(request: Request, response: Response) {
  if (!multiUserMode(response)) return true;
  const user = await userFromSession(request, response);
  const thread = response.locals.thread;
  return (
    canCollaborateOnThread(user, response.locals.workspace, thread) ||
    thread?.user_id === user?.id ||
    ["admin", "manager"].includes(user?.role ?? "")
  );
}

async function manageWorkspaceThread(
  request: Request,
  response: Response,
  next: NextFunction
) {
  if (await canManageWorkspaceThread(request, response)) {
    next();
    return;
  }

  response.status(403).json({
    error: "You do not have permission to modify this workspace thread.",
  });
}

export {
  validWorkspaceSlug,
  validWorkspaceAndThreadSlug,
  canManageWorkspaceThread,
  manageWorkspaceThread,
  requireWorkspaceParticipant,
};
