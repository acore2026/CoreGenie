import type { Request, Response, Router } from "express";
import { z } from "zod";
import { typedHandler } from "../../utils/http/typedHandler.ts";
import { ApiKey } from "../../models/apiKeys.ts";
import { getCustomModels } from "../../utils/helpers/customModels.ts";
import { WorkspaceChats } from "../../models/workspaceChats.ts";
import { EventLogs } from "../../models/eventLogs.ts";
import { exportChatsAsType } from "../../utils/helpers/chat/convertTo.ts";
import { validatedRequest } from "../../utils/middleware/validatedRequest.ts";
import {
  flexUserRoleValid,
  ROLES,
} from "../../utils/middleware/multiUserProtected.ts";
import { chatHistoryViewable } from "../../utils/middleware/chatHistoryViewable.ts";

const sqlValidationSchema = z.object({
  engine: z
    .string()
    .trim()
    .min(1, "Both engine and connection details are required."),
  connectionString: z
    .string()
    .trim()
    .min(1, "Both engine and connection details are required."),
});

function registerSystemLogsAndKeysEndpoints(app: Router) {
  app.get(
    "/system/api-keys",
    [validatedRequest],
    async (_: Request, response: Response) => {
      try {
        if (response.locals.multiUserMode) {
          return response.sendStatus(401).end();
        }

        const apiKeys = await ApiKey.where({});
        return response.status(200).json({
          apiKeys,
          error: null,
        });
      } catch (error) {
        console.error(error);
        response.status(500).json({
          apiKey: null,
          error: "Could not find an API Key.",
        });
      }
    }
  );

  app.post(
    "/system/generate-api-key",
    [validatedRequest],
    typedHandler(
      { body: z.object({ name: z.string().nullish() }).default({}) },
      async ({ body: parsedBody }, response) => {
        try {
          if (response.locals.multiUserMode) {
            return response.sendStatus(401).end();
          }

          const { name = null } = parsedBody;
          const { apiKey, error } = await ApiKey.create(null, name);
          await EventLogs.logEvent(
            "api_key_created",
            { name: apiKey?.name },
            response?.locals?.user?.id
          );
          return response.status(200).json({
            apiKey,
            error,
          });
        } catch (error) {
          console.error(error);
          response.status(500).json({
            apiKey: null,
            error: "Error generating api key.",
          });
        }
      }
    )
  );

  app.delete(
    "/system/api-key/:id",
    [validatedRequest],
    typedHandler(
      { params: z.object({ id: z.string().min(1) }) },
      async ({ params: routeParams }, response) => {
        try {
          if (response.locals.multiUserMode)
            return response.sendStatus(401).end();
          const { id } = routeParams;
          if (!id || isNaN(Number(id))) return response.sendStatus(400).end();

          await ApiKey.delete({ id: Number(id) });
          await EventLogs.logEvent(
            "api_key_deleted",
            { deletedBy: response.locals?.user?.username },
            response?.locals?.user?.id
          );
          return response.status(200).end();
        } catch (error) {
          console.error(error);
          response.status(500).end();
        }
      }
    )
  );

  app.post(
    "/system/custom-models",
    [validatedRequest, flexUserRoleValid([ROLES.admin])],
    typedHandler(
      {
        body: z.object({
          provider: z.string(),
          apiKey: z.string().nullish(),
          basePath: z.string().nullish(),
          options: z.record(z.string(), z.unknown()).optional(),
        }),
      },
      async ({ body: parsedBody }, response) => {
        try {
          const { provider, apiKey = null, basePath = null } = parsedBody;
          const { models, error } = await getCustomModels(
            provider,
            apiKey,
            basePath
          );
          return response.status(200).json({
            models,
            error,
          });
        } catch (error) {
          console.error(error);
          response.status(500).end();
        }
      }
    )
  );

  app.post(
    "/system/event-logs",
    [validatedRequest, flexUserRoleValid([ROLES.admin])],
    typedHandler(
      {
        body: z
          .object({
            offset: z.coerce.number().int().nonnegative().optional(),
            limit: z.coerce.number().int().nonnegative().optional(),
          })
          .default({}),
      },
      async ({ body: parsedBody }, response) => {
        try {
          const { offset = 0, limit = 10 } = parsedBody;
          const logs = await EventLogs.whereWithData(
            {},
            limit,
            offset * limit,
            {
              id: "desc",
            }
          );
          const totalLogs = await EventLogs.count();
          const hasPages = totalLogs > (offset + 1) * limit;

          response.status(200).json({ logs, hasPages, totalLogs });
        } catch (e) {
          console.error(e);
          response.sendStatus(500).end();
        }
      }
    )
  );

  app.delete(
    "/system/event-logs",
    [validatedRequest, flexUserRoleValid([ROLES.admin])],
    typedHandler(
      {
        body: z
          .object({
            offset: z.coerce.number().int().nonnegative().optional(),
            limit: z.coerce.number().int().nonnegative().optional(),
          })
          .default({}),
      },
      async (_, response) => {
        try {
          await EventLogs.delete();
          await EventLogs.logEvent(
            "event_logs_cleared",
            {},
            response?.locals?.user?.id
          );
          response.json({ success: true });
        } catch (e) {
          console.error(e);
          response.sendStatus(500).end();
        }
      }
    )
  );

  app.post(
    "/system/workspace-chats",
    [
      chatHistoryViewable,
      validatedRequest,
      flexUserRoleValid([ROLES.admin, ROLES.manager]),
    ],
    typedHandler(
      {
        body: z
          .object({
            offset: z.coerce.number().int().nonnegative().optional(),
            limit: z.coerce.number().int().nonnegative().optional(),
          })
          .default({}),
      },
      async ({ body: parsedBody }, response) => {
        try {
          const { offset = 0, limit = 20 } = parsedBody;
          const chats = await WorkspaceChats.whereWithData(
            {},
            limit,
            offset * limit,
            { id: "desc" }
          );
          const totalChats = await WorkspaceChats.count();
          const hasPages = totalChats > (offset + 1) * limit;

          response.status(200).json({ chats, hasPages, totalChats });
        } catch (e) {
          console.error(e);
          response.sendStatus(500).end();
        }
      }
    )
  );

  app.delete(
    "/system/workspace-chats/:id",
    [validatedRequest, flexUserRoleValid([ROLES.admin, ROLES.manager])],
    typedHandler(
      { params: z.object({ id: z.string().min(1) }) },
      async ({ params: routeParams }, response) => {
        try {
          const { id } = routeParams;
          if (Number(id) === -1) await WorkspaceChats.delete({});
          else await WorkspaceChats.delete({ id: Number(id) });
          response.json({ success: true, error: null });
        } catch (e) {
          console.error(e);
          response.sendStatus(500).end();
        }
      }
    )
  );

  app.get(
    "/system/export-chats",
    [
      chatHistoryViewable,
      validatedRequest,
      flexUserRoleValid([ROLES.manager, ROLES.admin]),
    ],
    async (request: Request, response: Response) => {
      try {
        const { type = "jsonl", chatType = "workspace" } = request.query;
        if (chatType !== "workspace")
          return response.status(400).json({ error: "Invalid chat type." });
        const { contentType, data } = await exportChatsAsType(
          String(type),
          String(chatType)
        );
        await EventLogs.logEvent(
          "exported_chats",
          {
            type,
            chatType,
          },
          response.locals.user?.id
        );
        response.setHeader("Content-Type", contentType);
        response.status(200).send(data);
      } catch (e) {
        console.error(e);
        response.sendStatus(500).end();
      }
    }
  );

  app.post(
    "/system/validate-sql-connection",
    [validatedRequest, flexUserRoleValid([ROLES.admin])],
    typedHandler(
      { body: sqlValidationSchema },
      async (
        {
          body: { engine, connectionString },
        }: { body: { engine: string; connectionString: string } },
        response
      ) => {
        try {
          const { validateConnection } =
            await import("../../services/sqlConnectors/index.ts");
          const result = await validateConnection(engine, { connectionString });

          if (!result.success) {
            return response.status(200).json({
              success: false,
              error: `Unable to connect to ${engine}. Please verify your connection details.`,
            });
          }

          response.status(200).json(result);
        } catch (error) {
          console.error("SQL validation error:", error);
          response.status(500).json({
            success: false,
            error: `Unable to connect to ${engine}. Please verify your connection details.`,
          });
        }
      }
    )
  );
}

export { registerSystemLogsAndKeysEndpoints };
