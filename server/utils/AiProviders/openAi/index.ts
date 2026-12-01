import {
  completeWorkspaceChat,
  type WorkspaceChatInput,
} from "../../helpers/chat/workspaceCompletion.ts";
import { sdkRequestOptions } from "../../boot/sdkTimeouts.ts";
import OpenAI from "openai";
import type { Response } from "express";
import {
  contextSection,
  messageArrayCompressor,
  type PromptOptions,
  type Embedder,
  type ChatRecord,
} from "../../helpers/chat/index.ts";
import type { Attachment } from "../../helpers/chat/responses.ts";
import { errorMessage } from "../../errors/message.ts";
import { randomUUID as uuidv4 } from "node:crypto";
import { NativeEmbedder } from "../../EmbeddingEngines/native/index.ts";
import {
  formatChatHistory,
  writeResponseChunk,
  clientAbortedHandler,
} from "../../helpers/chat/responses.ts";
import { MODEL_MAP } from "../modelMap/index.ts";
import { LLMPerformanceMonitor } from "../../helpers/chat/LLMPerformanceMonitor.ts";

class OpenAiLLM {
  readonly embedder: Embedder;
  readonly openai: OpenAI;
  readonly className: string;
  readonly model: string;
  readonly limits: { system: number; history: number; user: number };
  readonly defaultTemp: number;

  constructor(
    embedder: Embedder | null = null,
    modelPreference: string | null = null
  ) {
    if (!process.env.OPEN_AI_KEY) throw new Error("No OpenAI API key was set.");
    this.className = "OpenAiLLM";

    this.openai = new OpenAI({
      ...sdkRequestOptions(),
      apiKey: process.env.OPEN_AI_KEY,
    });
    this.model =
      modelPreference || process.env.OPEN_MODEL_PREF || "gpt-4.1-nano";
    this.limits = {
      history: this.promptWindowLimit() * 0.15,
      system: this.promptWindowLimit() * 0.15,
      user: this.promptWindowLimit() * 0.7,
    };

    this.embedder = embedder ?? new NativeEmbedder();
    this.defaultTemp = 0.7;
    this.log(
      `Initialized ${this.model} with context window ${this.promptWindowLimit()}`
    );
  }

  log(text: string, ...args: unknown[]) {
    console.log(`\x1b[36m[${this.className}]\x1b[0m ${text}`, ...args);
  }

  completeWorkspaceChat(input: WorkspaceChatInput) {
    return completeWorkspaceChat(this, input);
  }

  streamingEnabled() {
    return "streamGetChatCompletion" in this;
  }

  static promptWindowLimit(modelName: string) {
    return MODEL_MAP.get("openai", modelName) ?? 4_096;
  }

  promptWindowLimit() {
    return MODEL_MAP.get("openai", this.model) ?? 4_096;
  }

  // Short circuit if name has 'gpt' since we now fetch models from OpenAI API
  // via the user API key, so the model must be relevant and real.
  // and if somehow it is not, chat will fail but that is caught.
  // we don't want to hit the OpenAI api every chat because it will get spammed
  // and introduce latency for no reason.
  async isValidChatCompletionModel(modelName = "") {
    const isPreset =
      modelName.toLowerCase().includes("gpt") ||
      modelName.toLowerCase().startsWith("o");
    if (isPreset) return true;

    const model = await this.openai.models
      .retrieve(modelName)
      .then((modelObj) => modelObj)
      .catch(() => null);
    return !!model;
  }

  /**
   * Generates appropriate content array for a message + attachments.
   * @param {{userPrompt:string, attachments: import("../../helpers/index.ts").Attachment[]}}
   * @returns {string|object[]}
   */
  #generateContent({
    userPrompt,
    attachments = [],
  }: {
    userPrompt: string;
    attachments?: Attachment[];
  }) {
    if (!attachments.length) {
      return userPrompt;
    }

    const content: OpenAI.Responses.ResponseInputMessageContentList = [
      { type: "input_text", text: userPrompt },
    ];
    for (const attachment of attachments) {
      if (!attachment.contentString) continue;
      content.push({
        type: "input_image",
        image_url: attachment.contentString,
        detail: "auto",
      });
    }
    return content.flat();
  }

  /**
   * Construct the user prompt for this model.
   * @param {{attachments: import("../../helpers/index.ts").Attachment[]}} param0
   * @returns
   */
  constructPrompt({
    systemPrompt = "",
    contextTexts = [],
    chatHistory = [],
    userPrompt = "",
    attachments = [], // This is the specific attachment for only this prompt
  }: PromptOptions = {}) {
    const prompt = {
      role: "system" as const,
      content: `${systemPrompt}${contextSection(contextTexts)}`,
    };
    return [
      prompt,
      ...formatChatHistory(chatHistory, this.#generateContent),
      {
        role: "user" as const,
        content: this.#generateContent({ userPrompt, attachments }),
      },
    ];
  }

  /**
   * Determine the appropriate temperature for the model.
   * @param {string} modelName
   * @param {number} temperature
   * @returns {number}
   */
  #temperature(modelName: string, temperature: number) {
    // For models that don't support temperature
    // OpenAI accepts temperature 1
    const NO_TEMP_MODELS = ["o", "gpt-5"];

    if (NO_TEMP_MODELS.some((prefix) => modelName.startsWith(prefix))) {
      return 1;
    }

    return temperature;
  }

  async getChatCompletion(
    messages: OpenAI.Responses.EasyInputMessage[] = [],
    { temperature = 0.7 } = {}
  ) {
    if (!(await this.isValidChatCompletionModel(this.model)))
      throw new Error(
        `OpenAI chat: ${this.model} is not valid for chat completion!`
      );

    const result = await LLMPerformanceMonitor.measureAsyncFunction(
      this.openai.responses
        .create({
          model: this.model,
          input: messages,
          store: false,
          temperature: this.#temperature(this.model, temperature),
        })
        .catch((e) => {
          throw new Error(e.message);
        })
    );

    if (!result.output.hasOwnProperty("output_text")) return null;

    const usage = result.output.usage;
    return {
      textResponse: result.output.output_text,
      metrics: {
        prompt_tokens: usage?.input_tokens || 0,
        completion_tokens: usage?.output_tokens || 0,
        total_tokens: usage?.total_tokens || 0,
        outputTps: usage?.output_tokens
          ? usage?.output_tokens / result.duration
          : 0,
        duration: result.duration,
        model: this.model,
        provider: this.className,
        timestamp: new Date(),
      },
    };
  }

  async streamGetChatCompletion(
    messages: OpenAI.Responses.EasyInputMessage[] = [],
    { temperature = 0.7 } = {}
  ) {
    if (!(await this.isValidChatCompletionModel(this.model)))
      throw new Error(
        `OpenAI chat: ${this.model} is not valid for chat completion!`
      );

    const measuredStreamRequest = await LLMPerformanceMonitor.measureStream({
      func: this.openai.responses.create({
        model: this.model,
        stream: true,
        input: messages,
        store: false,
        temperature: this.#temperature(this.model, temperature),
      }),
      messages,
      runPromptTokenCalculation: false,
      modelTag: this.model,
      provider: this.className,
    });

    return measuredStreamRequest;
  }

  handleStream(
    response: Response,
    stream: Awaited<ReturnType<OpenAiLLM["streamGetChatCompletion"]>>,
    responseProps: { uuid?: string; sources?: unknown[] }
  ) {
    const { uuid = uuidv4(), sources = [] } = responseProps;

    let hasUsageMetrics = false;
    let usage: {
      completion_tokens: number;
      prompt_tokens?: number;
      total_tokens?: number;
      duration?: number;
    } = {
      completion_tokens: 0,
    };

    return new Promise<string>(async (resolve) => {
      let fullText = "";

      const handleAbort = () => {
        stream?.endMeasurement(usage);
        clientAbortedHandler(resolve, fullText);
      };
      response.on("close", handleAbort);

      try {
        for await (const chunk of stream) {
          if (chunk.type === "response.output_text.delta") {
            const token = chunk.delta;
            if (token) {
              fullText += token;
              if (!hasUsageMetrics) usage.completion_tokens++;

              writeResponseChunk(response, {
                uuid,
                sources: [],
                type: "textResponseChunk",
                textResponse: token,
                close: false,
                error: false,
              });
            }
          } else if (chunk.type === "response.completed") {
            const { response: res } = chunk;
            if (res.hasOwnProperty("usage") && !!res.usage) {
              hasUsageMetrics = true;
              usage = {
                ...usage,
                prompt_tokens: res.usage?.input_tokens || 0,
                completion_tokens: res.usage?.output_tokens || 0,
                total_tokens: res.usage?.total_tokens || 0,
              };
            }

            writeResponseChunk(response, {
              uuid,
              sources,
              type: "textResponseChunk",
              textResponse: "",
              close: true,
              error: false,
            });
            response.removeListener("close", handleAbort);
            stream?.endMeasurement(usage);
            resolve(fullText);
            break;
          }
        }
      } catch (e) {
        console.log(
          `\x1b[43m\x1b[34m[STREAMING ERROR]\x1b[0m ${errorMessage(e)}`
        );
        writeResponseChunk(response, {
          uuid,
          type: "abort",
          textResponse: null,
          sources: [],
          close: true,
          error: errorMessage(e),
        });
        stream?.endMeasurement(usage);
        resolve(fullText);
      }
    });
  }

  // Simple wrapper for dynamic embedder & normalize interface for all LLM implementations
  async embedTextInput(textInput: string | string[]) {
    return await this.embedder.embedTextInput(textInput);
  }
  async embedChunks(textChunks: string[] = []) {
    return await this.embedder.embedChunks(textChunks);
  }

  async compressMessages(
    promptArgs: PromptOptions = {},
    rawHistory: ChatRecord[] = []
  ) {
    const messageArray = this.constructPrompt(promptArgs);
    return await messageArrayCompressor(this, messageArray, rawHistory);
  }
}

export { OpenAiLLM };
