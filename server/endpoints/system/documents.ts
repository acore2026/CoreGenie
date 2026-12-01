import { z } from "zod";
import { typedHandler } from "../../utils/http/typedHandler.ts";
import { globalKnowledgeEndpoints } from "../globalKnowledge.ts";
import type { Request, Response, Router } from "express";
import { viewLocalFiles } from "../../utils/files/index.ts";
import { purgeDocument, purgeFolder } from "../../utils/files/purgeDocument.ts";
import { getVectorDbClass } from "../../utils/helpers/index.ts";
import { queryParams } from "../../utils/http/index.ts";
import { validatedRequest } from "../../utils/middleware/validatedRequest.ts";
import {
  flexUserRoleValid,
  ROLES,
} from "../../utils/middleware/multiUserProtected.ts";
import { CollectorApi } from "../../utils/collectorApi/index.ts";

function registerSystemDocumentEndpoints(app: Router) {
  app.get(
    "/system/system-vectors",
    [validatedRequest, flexUserRoleValid([ROLES.admin, ROLES.manager])],
    async (request: Request, response: Response) => {
      try {
        const query = queryParams(request);
        const VectorDb = getVectorDbClass();
        const vectorCount =
          typeof query.slug === "string" && query.slug
            ? await VectorDb.namespaceCount(query.slug)
            : await VectorDb.totalVectors();
        response.status(200).json({ vectorCount });
      } catch (e) {
        console.error((e as Error).message, e);
        response.sendStatus(500).end();
      }
    }
  );

  app.delete(
    "/system/remove-document",
    [validatedRequest, flexUserRoleValid([ROLES.admin, ROLES.manager])],
    typedHandler(
      { body: z.object({ name: z.string() }) },
      async ({ body: parsedBody }, response) => {
        try {
          const { name } = parsedBody;
          await purgeDocument(name);
          response.sendStatus(200).end();
        } catch (e) {
          console.error((e as Error).message, e);
          response.sendStatus(500).end();
        }
      }
    )
  );

  app.delete(
    "/system/remove-documents",
    [validatedRequest, flexUserRoleValid([ROLES.admin, ROLES.manager])],
    typedHandler(
      { body: z.object({ names: z.array(z.string()) }) },
      async ({ body: parsedBody }, response) => {
        try {
          const { names } = parsedBody;
          for (const name of names) await purgeDocument(name);
          response.sendStatus(200).end();
        } catch (e) {
          console.error((e as Error).message, e);
          response.sendStatus(500).end();
        }
      }
    )
  );

  app.delete(
    "/system/remove-folder",
    [validatedRequest, flexUserRoleValid([ROLES.admin, ROLES.manager])],
    typedHandler(
      { body: z.object({ name: z.string() }) },
      async ({ body: parsedBody }, response) => {
        try {
          const { name } = parsedBody;
          await purgeFolder(name);
          response.sendStatus(200).end();
        } catch (e) {
          console.error((e as Error).message, e);
          response.sendStatus(500).end();
        }
      }
    )
  );

  app.get(
    "/system/local-files",
    [validatedRequest, flexUserRoleValid([ROLES.admin, ROLES.manager])],
    async (_: Request, response: Response) => {
      try {
        const localFiles = await viewLocalFiles();
        response.status(200).json({ localFiles });
      } catch (e) {
        console.error((e as Error).message, e);
        response.sendStatus(500).end();
      }
    }
  );

  globalKnowledgeEndpoints(app);

  app.get(
    "/system/document-processing-status",
    [validatedRequest],
    async (_: Request, response: Response) => {
      try {
        const online = await new CollectorApi().online();
        response.sendStatus(online ? 200 : 503);
      } catch (e) {
        console.error((e as Error).message, e);
        response.sendStatus(500).end();
      }
    }
  );

  app.get(
    "/system/accepted-document-types",
    [validatedRequest],
    async (_: Request, response: Response) => {
      try {
        const types = await new CollectorApi().acceptedFileTypes();
        if (!types) {
          response.sendStatus(404).end();
          return;
        }

        response.status(200).json({ types });
      } catch (e) {
        console.error((e as Error).message, e);
        response.sendStatus(500).end();
      }
    }
  );
}

export { registerSystemDocumentEndpoints };
