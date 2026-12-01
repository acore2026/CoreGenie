import { Workspace } from "../models/workspace.ts";
import { WorkspaceThread } from "../models/workspaceThread.ts";
import { WorkspaceChats } from "../models/workspaceChats.ts";
import { z } from "zod";
import { typedHandler } from "../utils/http/typedHandler.ts";
import { errorMessage } from "../utils/errors/message.ts";
import type { Router, Request, Response } from "express";
import checkDiskSpaceModule from "check-disk-space";
const checkDiskSpace = checkDiskSpaceModule.default ?? checkDiskSpaceModule;
import { execSync } from "node:child_process";
import {
  getDeploymentVersion,
  getAnythingLLMUserAgent,
} from "../utils/deploymentVersion.ts";
import { SystemSettings } from "../models/systemSettings.ts";
import {
  flexUserRoleValid,
  ROLES,
} from "../utils/middleware/multiUserProtected.ts";
import { validatedRequest } from "../utils/middleware/validatedRequest.ts";
import {
  validExportTypes,
  sendChatHistoryFile,
} from "../utils/chats/exportChatToFile.ts";
import { multiUserMode, userFromSession } from "../utils/http/index.ts";

function utilEndpoints(app: Router) {
  if (!app) return;

  app.get("/utils/metrics", async (_: Request, response: Response) => {
    try {
      const metrics = {
        online: true,
        version: getGitVersion(),
        mode: (await SystemSettings.isMultiUserMode())
          ? "multi-user"
          : "single-user",
        vectorDB: process.env.VECTOR_DB || "lancedb",
        storage: await getDiskStorage(),
        appVersion: getDeploymentVersion(),
      };
      response.status(200).json(metrics);
    } catch (e) {
      console.error(e);
      response.sendStatus(500).end();
    }
  });

  app.post(
    "/export-chat/:type",
    [validatedRequest, flexUserRoleValid([ROLES.all])],
    typedHandler(
      {
        body: z.object({
          workspaceSlug: z.string(),
          threadSlug: z.string().nullish(),
        }),
        params: z.object({ type: z.string().min(1) }),
      },
      async (
        { raw: request, body: parsedBody, params: routeParams },
        response
      ) => {
        try {
          const { type } = routeParams;
          if (!validExportTypes.includes(type))
            return response.sendStatus(400).end();

          const { workspaceSlug, threadSlug } = parsedBody;

          const user = await userFromSession(request, response);
          const workspace = multiUserMode(response)
            ? await Workspace.getWithUser(user, { slug: String(workspaceSlug) })
            : await Workspace.get({ slug: String(workspaceSlug) });
          if (!workspace) return response.sendStatus(404).end();

          let thread;
          if (threadSlug) {
            thread = await WorkspaceThread.get({
              slug: String(threadSlug),
              user_id: user?.id || null,
            });
            if (!thread) return response.sendStatus(404).end();
          }

          const chats = await WorkspaceChats.where({
            workspaceId: workspace.id,
            user_id: user?.id || null,
            thread_id: thread?.id || null,
          });
          if (chats.length === 0) return response.sendStatus(400).end();

          const meta = {
            workspaceName: workspace.name,
            threadName: thread?.name || null,
          };

          return sendChatHistoryFile(response, chats, meta, type);
        } catch (e) {
          console.error(e);
          response.sendStatus(500).end();
        }
      }
    )
  );
}

function getGitVersion() {
  if (process.env.ANYTHING_LLM_RUNTIME === "docker") return "--";
  try {
    return execSync("git rev-parse HEAD").toString().trim();
  } catch (e) {
    console.error("getGitVersion", errorMessage(e));
    return "--";
  }
}

function byteToGigaByte(n: number) {
  return n / Math.pow(10, 9);
}

async function getDiskStorage() {
  try {
    const { free, size } = await checkDiskSpace("/");
    return {
      current: Math.floor(byteToGigaByte(free)),
      capacity: Math.floor(byteToGigaByte(size)),
    };
  } catch {
    return {
      current: null,
      capacity: null,
    };
  }
}

export {
  utilEndpoints,
  getGitVersion,
  getAnythingLLMUserAgent,
  getDeploymentVersion,
};
