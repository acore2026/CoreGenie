import { sdkRequestOptions } from "../../boot/sdkTimeouts.ts";
import OpenAI from "openai";
import {
  toChunks,
  reportEmbeddingProgress,
} from "../../helpers/embeddingChunks.ts";
import { embeddingError } from "../response.ts";

export class OpenAiEmbedder {
  readonly className = "OpenAiEmbedder";
  readonly maxConcurrentChunks = 500;
  readonly embeddingMaxChunkLength = 8191;
  readonly model = process.env.EMBEDDING_MODEL_PREF || "text-embedding-ada-002";
  readonly openai: OpenAI;

  constructor() {
    if (!process.env.OPEN_AI_KEY) throw new Error("No OpenAI API key was set.");
    this.openai = new OpenAI({
      ...sdkRequestOptions(),
      apiKey: process.env.OPEN_AI_KEY,
    });
  }

  log(text: string, ...args: unknown[]) {
    console.log(`\x1b[36m[${this.className}]\x1b[0m ${text}`, ...args);
  }

  async embedTextInput(input: string | string[]) {
    const vectors = await this.embedChunks(
      Array.isArray(input) ? input : [input]
    );
    return vectors?.[0] ?? [];
  }

  async embedChunks(textChunks: string[] = []) {
    this.log(`Embedding ${textChunks.length} chunks...`);
    let processed = 0;
    const batches: string[][] = toChunks(textChunks, this.maxConcurrentChunks);
    const results = await Promise.all(
      batches.map(async (input) => {
        try {
          const response = await this.openai.embeddings.create({
            model: this.model,
            input,
          });
          return { data: response.data };
        } catch (cause) {
          const { type, message } = embeddingError(cause);
          return { error: `[${type}]: ${message}` };
        } finally {
          processed += input.length;
          reportEmbeddingProgress(processed, textChunks.length);
        }
      })
    );
    const errors = results.flatMap((result) =>
      result.error ? [result.error] : []
    );
    if (errors.length)
      throw new Error(
        `OpenAI Failed to embed: ${[...new Set(errors)].join(", ")}`
      );
    const data = results.flatMap((result) => result.data ?? []);
    return data.length && data.every((item) => Object.hasOwn(item, "embedding"))
      ? data.map((item) => item.embedding)
      : null;
  }
}
