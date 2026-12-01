import { z } from "zod";
import { typedHandler } from "../utils/http/typedHandler.ts";
import { errorMessage } from "../utils/errors/message.ts";
import type { Router, Request, Response } from "express";
import { validKey } from "../config-sync/files.ts";
import { validatedRequest } from "../utils/middleware/validatedRequest.ts";
import {
  flexUserRoleValid,
  ROLES,
} from "../utils/middleware/multiUserProtected.ts";
import * as sync from "../config-sync/index.ts";

function configSyncEndpoints(app: Router) {
  const middleware = [validatedRequest, flexUserRoleValid([ROLES.admin])];
  app.get(
    "/admin/config-sync",
    middleware,
    (_request: Request, response: Response) => response.json(sync.status())
  );
  app.get(
    "/admin/config-sync/detail",
    middleware,
    async (request: Request, response: Response) => {
      try {
        response.json(
          await sync.detail(
            typeof request.query.key === "string" ? request.query.key : ""
          )
        );
      } catch (error) {
        response.status(400).json({ error: errorMessage(error) });
      }
    }
  );
  app.post(
    "/admin/config-sync/reconcile",
    middleware,
    typedHandler({ params: z.object({}) }, async (_, response) => {
      try {
        response.json(await sync.reconcile());
      } catch (error) {
        response.status(400).json({ error: errorMessage(error) });
      }
    })
  );
  app.post(
    "/admin/config-sync/resolve",
    middleware,
    typedHandler(
      {
        body: z.object({
          key: z.string(),
          side: z.enum(["file", "database"]),
          fileHash: z
            .string()
            .nullish()
            .transform((value) => value ?? null),
          databaseHash: z
            .string()
            .nullish()
            .transform((value) => value ?? null),
        }),
      },
      async ({ body: parsedBody }, response) => {
        try {
          const { key, side, fileHash, databaseHash } = parsedBody || {};
          if (!sync.enabled()) throw new Error("尚未启用配置同步。");
          validKey(key);
          if (!["file", "database"].includes(side))
            throw new Error("请选择文件版本或数据库版本。");
          const result = await sync.reconcile({
            key,
            side,
            fileHash,
            databaseHash,
          });
          const item = result.items.find((entry) => entry.key === key);
          if (item?.status === "error")
            return response.status(409).json({ error: item.error });
          response.json(result);
        } catch (error) {
          response.status(400).json({ error: errorMessage(error) });
        }
      }
    )
  );
}

export { configSyncEndpoints };
