import { z } from "zod";
import { typedHandler } from "../../../utils/http/typedHandler.ts";
import { errorMessage } from "../../../utils/errors/message.ts";
import type { Router, Request, Response } from "express";
import { v4 as uuidv4 } from "uuid";
import { Document } from "../../../models/documents.ts";
import { Workspace } from "../../../models/workspace.ts";
import { getEmbeddingEngineSelection } from "../../../utils/helpers/index.ts";
import { validApiKey } from "../../../utils/middleware/validApiKey.ts";
import { EventLogs } from "../../../models/eventLogs.ts";
import { OpenAICompatibleChat } from "../../../utils/chats/openaiCompatible.ts";
import { extractTextContent, extractAttachments } from "./helpers.ts";

const messageSchema = z.looseObject({
  role: z.string(),
  content: z
    .union([z.string(), z.array(z.looseObject({ type: z.string() }))])
    .nullish(),
});
const embeddingInput = z.union([z.string(), z.array(z.string())]);
function apiOpenAICompatibleEndpoints(app: Router) {
  if (!app) return;

  app.get(
    "/v1/openai/models",
    [validApiKey],
    async (_: Request, response: Response) => {
      /*
    #swagger.tags = ['OpenAI Compatible Endpoints']
    #swagger.description = 'Get all available "models" which are workspaces you can use for chatting.'
    #swagger.responses[200] = {
      content: {
        "application/json": {
          "schema": {
            "type": "object",
            "example": {
              "object": "list",
              "data": [
                {
                  "id": "model-id-0",
                  "object": "model",
                  "created": 1686935002,
                  "owned_by": "organization-owner"
                },
                {
                  "id": "model-id-1",
                  "object": "model",
                  "created": 1686935002,
                  "owned_by": "organization-owner"
                }
              ]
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
        const data = [];
        const workspaces = await Workspace.where();
        for (const workspace of workspaces) {
          data.push({
            id: workspace.slug,
            object: "model",
            created: Math.floor(Number(new Date(workspace.createdAt)) / 1000),
            owned_by: workspace?.chatProvider || process.env.LLM_PROVIDER,
          });
        }
        return response.status(200).json({
          object: "list",
          data,
        });
      } catch (e) {
        console.error(errorMessage(e), e);
        response.sendStatus(500).end();
      }
    }
  );

  app.post(
    "/v1/openai/chat/completions",
    [validApiKey],
    typedHandler(
      {
        body: z.object({
          model: z.string(),
          messages: z.array(messageSchema),
          temperature: z.coerce.number().optional(),
          stream: z.boolean().optional(),
        }),
      },
      async ({ body: parsedBody }, response) => {
        /*
      #swagger.tags = ['OpenAI Compatible Endpoints']
      #swagger.description = 'Execute a chat with a workspace with OpenAI compatibility. Supports streaming as well. Model must be a workspace slug from /models.'
      #swagger.requestBody = {
          description: 'Send a prompt to the workspace with full use of documents as if sending a chat in AnythingLLM. Only supports some values of OpenAI API. See example below.',
          required: true,
          content: {
            "application/json": {
              example: {
                messages: [
                {"role":"system", content: "You are a helpful assistant"},
                {"role":"user", content: "What is AnythingLLM?"},
                {"role":"assistant", content: "AnythingLLM is...."},
                {"role":"user", content: "Follow up question..."}
                ],
                model: "sample-workspace",
                stream: true,
                temperature: 0.7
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
          const {
            model,
            messages = [],
            temperature,
            stream = false,
          } = parsedBody;
          const workspace = await Workspace.get({ slug: String(model) });
          if (!workspace) return response.status(401).end();

          const userMessage = messages.pop();
          if (userMessage?.role !== "user") {
            return response.status(400).json({
              id: uuidv4(),
              type: "abort",
              textResponse: null,
              sources: [],
              close: true,
              error:
                "No user prompt found. Must be last element in message array with 'user' role.",
            });
          }

          const systemPrompt =
            messages.find((chat) => chat.role === "system")?.content ?? null;
          const history =
            messages.filter((chat) => chat.role !== "system") ?? [];

          if (!stream) {
            const chatResult = await OpenAICompatibleChat.chatSync({
              workspace,
              systemPrompt,
              history,
              prompt: extractTextContent(userMessage.content),
              attachments: extractAttachments(userMessage.content),
              temperature: Number(temperature),
            });

            await EventLogs.logEvent("api_sent_chat", {
              workspaceName: workspace?.name,
              chatModel: workspace?.chatModel || "System Default",
            });
            return response.status(200).json(chatResult);
          }

          response.setHeader("Cache-Control", "no-cache");
          response.setHeader("Content-Type", "text/event-stream");
          response.setHeader("Access-Control-Allow-Origin", "*");
          response.setHeader("Connection", "keep-alive");
          response.flushHeaders();

          await OpenAICompatibleChat.streamChat({
            workspace,
            systemPrompt,
            history,
            prompt: extractTextContent(userMessage.content),
            attachments: extractAttachments(userMessage.content),
            temperature: Number(temperature),
            response,
          });
          await EventLogs.logEvent("api_sent_chat", {
            workspaceName: workspace?.name,
            chatModel: workspace?.chatModel || "System Default",
          });
          response.end();
        } catch (e) {
          console.error(errorMessage(e), e);
          response.status(500).end();
        }
      }
    )
  );

  app.post(
    "/v1/openai/embeddings",
    [validApiKey],
    typedHandler(
      {
        body: z.object({
          input: embeddingInput.optional(),
          inputs: embeddingInput.optional(),
        }),
      },
      async ({ body: parsedBody }, response) => {
        /*
      #swagger.tags = ['OpenAI Compatible Endpoints']
      #swagger.description = 'Get the embeddings of any arbitrary text string. This will use the embedder provider set in the system. Please ensure the token length of each string fits within the context of your embedder model.'
      #swagger.requestBody = {
          description: 'The input string(s) to be embedded. If the text is too long for the embedder model context, it will fail to embed. The vector and associated chunk metadata will be returned in the array order provided',
          required: true,
          content: {
            "application/json": {
              example: {
                input: [
                "This is my first string to embed",
                "This is my second string to embed",
                ],
                model: null,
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
          // Support input or "inputs" (for backwards compatibility) as an array of strings or a single string
          // TODO: "inputs" key support will eventually be fully removed.
          let input = body?.input || body?.inputs || [];
          // if input is not an array, make it an array and force to string content
          if (!Array.isArray(input)) input = [String(input)];

          if (Array.isArray(input)) {
            if (input.length === 0)
              throw new Error("Input array cannot be empty.");
            const validArray = input.every((text) => typeof text === "string");
            if (!validArray)
              throw new Error("All inputs to be embedded must be strings.");
          }

          const Embedder = getEmbeddingEngineSelection();
          const embeddings = await Embedder.embedChunks(input);
          if (!embeddings) throw new Error("Embedding generation failed.");
          const data = embeddings.map((embedding, index) => ({
            object: "embedding",
            embedding,
            index,
          }));

          return response.status(200).json({
            object: "list",
            data,
            model: Embedder.model,
          });
        } catch (e) {
          console.error(errorMessage(e), e);
          response.status(500).end();
        }
      }
    )
  );

  app.get(
    "/v1/openai/vector_stores",
    [validApiKey],
    async (request: Request, response: Response) => {
      /*
      #swagger.tags = ['OpenAI Compatible Endpoints']
      #swagger.description = 'List all the vector database collections connected to AnythingLLM. These are essentially workspaces but return their unique vector db identifier - this is the same as the workspace slug.'
      #swagger.responses[200] = {
        content: {
          "application/json": {
            "schema": {
              "type": "object",
              "example": {
                "data": [
                  {
                    "id": "slug-here",
                    "object": "vector_store",
                    "name": "My workspace",
                    "file_counts": {
                      "total": 3
                    },
                    "provider": "LanceDB"
                  }
                ]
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
        // We dump all in the first response and despite saying there is
        // not more data the library still checks with a query param so if
        // we detect one - respond with nothing.
        if (Object.keys(request?.query ?? {}).length !== 0) {
          return response.status(200).json({
            data: [],
            has_more: false,
          });
        }

        const data = [];
        const VectorDBProvider = process.env.VECTOR_DB || "lancedb";
        const workspaces = await Workspace.where();

        for (const workspace of workspaces) {
          data.push({
            id: workspace.slug,
            object: "vector_store",
            name: workspace.name,
            file_counts: {
              total: await Document.count({
                workspaceId: Number(workspace.id),
              }),
            },
            provider: VectorDBProvider,
          });
        }
        return response.status(200).json({
          first_id: [...data].splice(0)?.[0]?.id,
          last_id: [...data].splice(-1)?.[0]?.id ?? data.splice(1)?.[0]?.id,
          data,
          has_more: false,
        });
      } catch (e) {
        console.error(errorMessage(e), e);
        response.status(500).end();
      }
    }
  );
}

export { apiOpenAICompatibleEndpoints };
