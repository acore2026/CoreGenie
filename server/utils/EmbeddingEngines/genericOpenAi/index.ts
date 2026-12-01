import { sdkRequestOptions } from "../../boot/sdkTimeouts.ts";
import {
  toChunks,
  maximumChunkLength,
  reportEmbeddingProgress,
} from "../../helpers/embeddingChunks.ts";
import OpenAI from "openai";
import { embeddingError } from "../response.ts";

export class GenericOpenAiEmbedder {
  readonly className = "GenericOpenAiEmbedder";
  readonly openai: OpenAI;
  readonly basePath: string;
  readonly model = process.env.EMBEDDING_MODEL_PREF ?? null;
  readonly embeddingMaxChunkLength: number;
  constructor() {
    if (!process.env.EMBEDDING_BASE_PATH)
      throw new Error(
        "GenericOpenAI must have a valid base path to use for the api."
      );

    this.basePath = process.env.EMBEDDING_BASE_PATH;
    this.openai = new OpenAI({
      ...sdkRequestOptions(),
      baseURL: this.basePath,
      apiKey: process.env.GENERIC_OPEN_AI_EMBEDDING_API_KEY ?? "",
      defaultHeaders: process.env.GENERIC_OPEN_AI_EMBEDDING_API_KEY
        ? undefined
        : { Authorization: null },
    });

    this.embeddingMaxChunkLength = maximumChunkLength();

    // this.maxConcurrentChunks is delegated to the getter below.
    // Refer to your specific model and provider you use this class with to determine a valid maxChunkLength
    this.log(`Initialized ${this.model}`, {
      baseURL: this.basePath,
      maxConcurrentChunks: this.maxConcurrentChunks,
      embeddingMaxChunkLength: this.embeddingMaxChunkLength,
    });
  }

  log(text: string, ...args: unknown[]) {
    console.log(`\x1b[36m[${this.className}]\x1b[0m ${text}`, ...args);
  }

  /**
   * returns the `GENERIC_OPEN_AI_EMBEDDING_API_DELAY_MS` env variable as a number or null if the env variable is not set or is not a number.
   * The minimum delay is 500ms.
   *
   * For some implementation this is necessary to avoid 429 errors due to rate limiting or
   * hardware limitations where a single-threaded process is not able to handle the requests fast enough.
   * @returns {number}
   */
  get apiRequestDelay() {
    if (!("GENERIC_OPEN_AI_EMBEDDING_API_DELAY_MS" in process.env)) return null;
    if (isNaN(Number(process.env.GENERIC_OPEN_AI_EMBEDDING_API_DELAY_MS)))
      return null;
    const delayTimeout = Number(
      process.env.GENERIC_OPEN_AI_EMBEDDING_API_DELAY_MS
    );
    if (delayTimeout < 500) return 500; // minimum delay of 500ms
    return delayTimeout;
  }

  /**
   * runs the delay if it is set and valid.
   * @returns {Promise<void>}
   */
  async runDelay() {
    const delay = this.apiRequestDelay;
    if (!delay) return;
    this.log(`Delaying new batch request for ${this.apiRequestDelay}ms`);
    await new Promise((resolve) => setTimeout(resolve, delay));
  }

  /**
   * returns the `GENERIC_OPEN_AI_EMBEDDING_MAX_CONCURRENT_CHUNKS` env variable as a number
   * or 500 if the env variable is not set or is not a number.
   * @returns {number}
   */
  get maxConcurrentChunks() {
    if (!process.env.GENERIC_OPEN_AI_EMBEDDING_MAX_CONCURRENT_CHUNKS)
      return 500;
    if (
      isNaN(Number(process.env.GENERIC_OPEN_AI_EMBEDDING_MAX_CONCURRENT_CHUNKS))
    )
      return 500;
    return Number(process.env.GENERIC_OPEN_AI_EMBEDDING_MAX_CONCURRENT_CHUNKS);
  }

  /**
   * Optional prefix prepended to each text passage before embedding. Empty by default
   * for backwards compatibility. Required by asymmetric models like
   * Qwen3-Embedding, which expect passage chunks wrapped as
   * `Instruct: <task>`
   * @returns {string}
   */
  get embeddingPrefix() {
    if (!("GENERIC_OPEN_AI_EMBEDDING_PASSAGE_PREFIX" in process.env)) return "";
    this.log(
      `Embedding prefix: \x1b[43m\x1b[30m${process.env.GENERIC_OPEN_AI_EMBEDDING_PASSAGE_PREFIX}\x1b[0m`
    );
    return process.env.GENERIC_OPEN_AI_EMBEDDING_PASSAGE_PREFIX;
  }

  /**
   * Optional prefix prepended to each query before embedding. Empty by
   * default. Most asymmetric models (Qwen3-Embedding included) leave queries
   * unwrapped, but some BGE/E5 variants expect a `query: ` prefix.
   * @returns {string}
   */
  get queryPrefix() {
    if (!("GENERIC_OPEN_AI_EMBEDDING_QUERY_PREFIX" in process.env)) return "";
    this.log(
      `Query prefix: \x1b[43m\x1b[30m${process.env.GENERIC_OPEN_AI_EMBEDDING_QUERY_PREFIX}\x1b[0m`
    );
    return process.env.GENERIC_OPEN_AI_EMBEDDING_QUERY_PREFIX;
  }

  /**
   * Apply the query prefix to the text input if it is required by the model.
   * eg: nomic-embed-text-v1 requires a query prefix for embedding/searching.
   * @param {string|string[]} textInput - The text to embed.
   * @returns {string|string[]} The text with the prefix applied.
   */
  #applyQueryPrefix(textInput: string | string[]) {
    if (!this.queryPrefix) return textInput;
    if (Array.isArray(textInput))
      return textInput.map((text) => `${this.queryPrefix}${text}`);
    return `${this.queryPrefix}${textInput}`;
  }

  async embedTextInput(textInput: string | string[]) {
    textInput = this.#applyQueryPrefix(textInput);
    const result = await this.embedChunks(
      Array.isArray(textInput) ? textInput : [textInput]
    );
    return result?.[0] || [];
  }

  async embedChunks(textChunks: string[] = []) {
    // Because there is a hard POST limit on how many chunks can be sent at once to OpenAI (~8mb)
    // we sequentially execute each max batch of text chunks possible.
    // Refer to constructor maxConcurrentChunks for more info.
    const allResults = [];
    for (const chunk of toChunks(textChunks, this.maxConcurrentChunks)) {
      try {
        // Compatible endpoints may choose a server-default model when the client sends null.
        const response = await this.openai.embeddings.create({
          // OpenAI v4 types only its hosted API. Compatible local endpoints accept
          // JSON null here to select their configured default model.
          model: this.model as string,
          input: chunk,
        });
        allResults.push(...(response.data ?? []));
      } catch (cause) {
        throw new Error(
          `GenericOpenAI Failed to embed: ${embeddingError(cause).message}`
        );
      }
      reportEmbeddingProgress(allResults.length, textChunks.length);
      if (this.apiRequestDelay) await this.runDelay();
    }

    return allResults.length > 0 &&
      allResults.every((embd) => embd.hasOwnProperty("embedding"))
      ? allResults.map((embd) => embd.embedding)
      : null;
  }
}
