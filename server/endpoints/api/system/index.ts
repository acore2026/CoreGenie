import { z } from "zod";
import { typedHandler } from "../../../utils/http/typedHandler.ts";
import { errorMessage } from "../../../utils/errors/message.ts";
import type { Router, Request, Response } from "express";
import { EventLogs } from "../../../models/eventLogs.ts";
import { SystemSettings } from "../../../models/systemSettings.ts";
import { purgeDocument } from "../../../utils/files/purgeDocument.ts";
import { getVectorDbClass } from "../../../utils/helpers/index.ts";
import {
  exportChatsAsType,
  validExportTypes,
} from "../../../utils/helpers/chat/convertTo.ts";
import { dumpENV, updateENV } from "../../../utils/helpers/updateENV.ts";
import { validApiKey } from "../../../utils/middleware/validApiKey.ts";

function apiSystemEndpoints(app: Router) {
  if (!app) return;

  app.get("/v1/system/env-dump", async (_: Request, response: Response) => {
    /*
   #swagger.tags = ['System Settings']
   #swagger.description = 'Dump all settings to file storage'
   #swagger.responses[403] = {
     schema: {
       "$ref": "#/definitions/InvalidAPIKey"
     }
   }
   */
    try {
      if (process.env.NODE_ENV !== "production")
        return response.sendStatus(200).end();
      dumpENV();
      response.sendStatus(200).end();
    } catch (e) {
      console.error(errorMessage(e), e);
      response.sendStatus(500).end();
    }
  });

  app.get(
    "/v1/system",
    [validApiKey],
    async (_: Request, response: Response) => {
      /*
    #swagger.tags = ['System Settings']
    #swagger.description = 'Get all current system settings that are defined.'
    #swagger.responses[200] = {
      content: {
        "application/json": {
          schema: {
            type: 'object',
            example: {
             "settings": {
                "VectorDB": "pinecone",
                "PineConeKey": true,
                "PineConeIndex": "my-pinecone-index",
                "LLMProvider": "azure",
                "[KEY_NAME]": "KEY_VALUE",
              }
            }
          }
        }
      }
    }
    #swagger.responses[403] = {
      schema: {
        "$ref": "#/definitions/InvalidAPIKey"
      }
    }
    */
      try {
        const settings = await SystemSettings.currentSettings();
        response.status(200).json({ settings });
      } catch (e) {
        console.error(errorMessage(e), e);
        response.sendStatus(500).end();
      }
    }
  );

  app.get(
    "/v1/system/vector-count",
    [validApiKey],
    async (_: Request, response: Response) => {
      /*
    #swagger.tags = ['System Settings']
    #swagger.description = 'Number of all vectors in connected vector database'
    #swagger.responses[200] = {
      content: {
        "application/json": {
          schema: {
            type: 'object',
            example: {
             "vectorCount": 5450
            }
          }
        }
      }
    }
    #swagger.responses[403] = {
      schema: {
        "$ref": "#/definitions/InvalidAPIKey"
      }
    }
    */
      try {
        const VectorDb = getVectorDbClass();
        const vectorCount = await VectorDb.totalVectors();
        response.status(200).json({ vectorCount });
      } catch (e) {
        console.error(errorMessage(e), e);
        response.sendStatus(500).end();
      }
    }
  );

  app.post(
    "/v1/system/update-env",
    [validApiKey],
    typedHandler(
      {
        body: z.record(
          z.string(),
          z.union([z.string(), z.boolean(), z.number()]).transform(String)
        ),
      },
      async ({ body: parsedBody }, response) => {
        /*
      #swagger.tags = ['System Settings']
      #swagger.description = 'Update a system setting or preference.'
      #swagger.requestBody = {
        description: 'Key pair object that matches a valid setting and value. Get keys from GET /v1/system or refer to codebase.',
        required: true,
        content: {
          "application/json": {
            example: {
              VectorDB: "lancedb",
              AnotherKey: "updatedValue"
            }
          }
        }
      }
      #swagger.responses[200] = {
        content: {
          "application/json": {
            schema: {
              type: 'object',
              example: {
                newValues: {"[ENV_KEY]": 'Value'},
                error: 'error goes here, otherwise null'
              }
            }
          }
        }
      }
      #swagger.responses[403] = {
        schema: {
          "$ref": "#/definitions/InvalidAPIKey"
        }
      }
      */
        try {
          const body = parsedBody;
          const { newValues, error } = await updateENV(body);
          response.status(200).json({ newValues, error });
        } catch (e) {
          console.error(errorMessage(e), e);
          response.sendStatus(500).end();
        }
      }
    )
  );

  app.get(
    "/v1/system/export-chats",
    [validApiKey],
    async (request: Request, response: Response) => {
      /*
    #swagger.tags = ['System Settings']
    #swagger.description = 'Export all of the chats from the system in a known format. Output depends on the type sent. Will be send with the correct header for the output.'
   #swagger.parameters['type'] = {
      in: 'query',
      description: "Export format jsonl, json, csv, jsonAlpaca",
      required: false,
      type: 'string'
    }
    #swagger.responses[200] = {
      content: {
        "application/json": {
          schema: {
            type: 'object',
            example: [
              {
                "role": "user",
                "content": "What is AnythinglLM?"
              },
              {
                "role": "assistant",
                "content": "AnythingLLM is a knowledge graph and vector database management system built using NodeJS express server. It provides an interface for handling all interactions, including vectorDB management and LLM (Language Model) interactions."
              },
            ]
          }
        }
      }
    }
    #swagger.responses[403] = {
      schema: {
        "$ref": "#/definitions/InvalidAPIKey"
      }
    }
    */
      try {
        const { type = "jsonl" } = request.query;
        if (typeof type !== "string" || !validExportTypes.includes(type)) {
          response.status(400).json({
            message: `Invalid export type: ${type}. Must be one of ${validExportTypes.join(", ")}`,
          });
          return;
        }

        const { contentType, data } = await exportChatsAsType(
          type,
          "workspace"
        );
        await EventLogs.logEvent("exported_chats", {
          type,
        });
        response.setHeader("Content-Type", contentType);
        response.status(200).send(data);
      } catch (e) {
        console.error(errorMessage(e), e);
        response.sendStatus(500).end();
      }
    }
  );
  app.delete(
    "/v1/system/remove-documents",
    [validApiKey],
    typedHandler(
      { body: z.object({ names: z.array(z.string()) }) },
      async ({ body: parsedBody }, response) => {
        /*
      #swagger.tags = ['System Settings']
      #swagger.description = 'Permanently remove documents from the system.'
      #swagger.requestBody = {
        description: 'Array of document names to be removed permanently.',
        required: true,
        content: {
          "application/json": {
            schema: {
              type: 'object',
              properties: {
                names: {
                  type: 'array',
                  items: {
                    type: 'string'
                  },
                  example: [
                    "custom-documents/file.txt-fc4beeeb-e436-454d-8bb4-e5b8979cb48f.json"
                  ]
                }
              }
            }
          }
        }
      }
      #swagger.responses[200] = {
        description: 'Documents removed successfully.',
        content: {
          "application/json": {
            schema: {
              type: 'object',
              example: {
                success: true,
                message: 'Documents removed successfully'
              }
            }
          }
        }
      }
      #swagger.responses[403] = {
        description: 'Forbidden',
        schema: {
          "$ref": "#/definitions/InvalidAPIKey"
        }
      }
      #swagger.responses[500] = {
        description: 'Internal Server Error'
      }
      */
        try {
          const { names } = parsedBody;
          for (const name of names) await purgeDocument(name);
          response
            .status(200)
            .json({ success: true, message: "Documents removed successfully" })
            .end();
        } catch (e) {
          console.error(errorMessage(e), e);
          response.sendStatus(500).end();
        }
      }
    )
  );
}

export { apiSystemEndpoints };
