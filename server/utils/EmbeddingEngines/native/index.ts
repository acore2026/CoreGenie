import path from "node:path";
import fs from "node:fs";
import { randomUUID } from "node:crypto";
import type { FeatureExtractionPipeline } from "@xenova/transformers";
import {
  toChunks,
  reportEmbeddingProgress,
} from "../../helpers/embeddingChunks.ts";
import { serverRoot } from "../../paths.mts";
import { SUPPORTED_NATIVE_EMBEDDING_MODELS } from "./constants.ts";

type NativeModel = keyof typeof SUPPORTED_NATIVE_EMBEDDING_MODELS;
const REQUIRED_MODEL_FILES: ReadonlyArray<readonly [string, number]> = [
  ["config.json", 2],
  ["tokenizer.json", 100],
  ["tokenizer_config.json", 2],
  [path.join("onnx", "model_quantized.onnx"), 1024 * 1024],
];

function modelFilesPresent(modelPath: string) {
  return REQUIRED_MODEL_FILES.every(([relativePath, minimumBytes]) => {
    try {
      const stats = fs.statSync(path.join(modelPath, relativePath));
      return stats.isFile() && stats.size >= minimumBytes;
    } catch {
      return false;
    }
  });
}

class NativeEmbedder {
  readonly className = "NativeEmbedder";
  readonly model: NativeModel;
  readonly modelInfo: (typeof SUPPORTED_NATIVE_EMBEDDING_MODELS)[NativeModel];
  readonly cacheDir: string;
  readonly modelPath: string;
  modelDownloaded: boolean;
  readonly maxConcurrentChunks: number;
  readonly embeddingMaxChunkLength: number;
  static defaultModel: NativeModel = "Xenova/all-MiniLM-L6-v2";

  // ONNX sessions cannot be freed on onnxruntime-node 1.14 (dispose() is a
  // no-op), so we must only ever create one pipeline per model.
  static #pipelines = new Map<string, FeatureExtractionPipeline>();
  static #pipelinePromises = new Map<
    string,
    Promise<FeatureExtractionPipeline>
  >();

  /**
   * Supported embedding models for native.
   * @type {Record<string, {
   *   chunkPrefix: string;
   *   queryPrefix: string;
   *   apiInfo: {
   *     id: string;
   *     name: string;
   *     description: string;
   *     lang: string;
   *     size: string;
   *     modelCard: string;
   *   };
   * }>}
   */
  static supportedModels = SUPPORTED_NATIVE_EMBEDDING_MODELS;

  // This is a folder that Mintplex Labs hosts for those who cannot capture the HF model download
  // endpoint for various reasons. This endpoint is not guaranteed to be active or maintained
  // and may go offline at any time at Mintplex Labs's discretion.
  #fallbackHost = "https://cdn.anythingllm.com/support/models/";

  constructor() {
    this.model = NativeEmbedder._getEmbeddingModel();
    this.modelInfo = NativeEmbedder.supportedModels[this.model];
    this.cacheDir = path.resolve(
      process.env.STORAGE_DIR
        ? path.resolve(process.env.STORAGE_DIR, `models`)
        : path.join(serverRoot, "storage/models")
    );
    this.modelPath = path.resolve(this.cacheDir, ...this.model.split("/"));
    // Transformers creates the model directory before every artifact has
    // finished downloading. Treating that directory as a complete cache makes
    // concurrent processes switch to local-only mode while the ONNX file is
    // still absent or partial.
    this.modelDownloaded = modelFilesPresent(this.modelPath);

    // Limit of how many strings we can process in a single pass to stay with resource or network limits
    this.maxConcurrentChunks = this.modelInfo.maxConcurrentChunks;
    this.embeddingMaxChunkLength = this.modelInfo.embeddingMaxChunkLength;

    // Make directory when it does not exist in existing installations
    if (!fs.existsSync(this.cacheDir)) fs.mkdirSync(this.cacheDir);
    this.log(`Initialized ${this.model}`);
  }

  log(text: string, ...args: unknown[]) {
    console.log(`\x1b[36m[${this.className}]\x1b[0m ${text}`, ...args);
  }

  /**
   * Get the selected model from the environment variable.
   * @returns {string}
   */
  static _getEmbeddingModel(): NativeModel {
    const envModel =
      process.env.EMBEDDING_MODEL_PREF ?? NativeEmbedder.defaultModel;
    if (Object.hasOwn(NativeEmbedder.supportedModels, envModel))
      return envModel as NativeModel;
    return NativeEmbedder.defaultModel;
  }

  get embeddingPrefix() {
    return NativeEmbedder.supportedModels[this.model]?.chunkPrefix || "";
  }

  get queryPrefix() {
    return NativeEmbedder.supportedModels[this.model]?.queryPrefix || "";
  }

  /**
   * Get the available models in an API response format
   * we can use to populate the frontend dropdown.
   * @returns {{id: string, name: string, description: string, lang: string, size: string, modelCard: string}[]}
   */
  static availableModels() {
    return Object.values(NativeEmbedder.supportedModels).map(
      (model) => model.apiInfo
    );
  }

  /**
   * Get the embedding model to use.
   * We only support a few models and will default to the default model if the environment variable is not set or not supported.
   *
   * Why only a few? Because we need to mirror them on the CDN so non-US users can download them.
   * eg: "Xenova/all-MiniLM-L6-v2"
   * eg: "Xenova/nomic-embed-text-v1"
   * @returns {string}
   */
  getEmbeddingModel() {
    return NativeEmbedder._getEmbeddingModel();
  }

  /**
   * Get the embedding model info.
   *
   * Will always fallback to the default model if the model is not supported.
   * @returns {Object}
   */
  getEmbedderInfo() {
    const model = this.getEmbeddingModel();
    return NativeEmbedder.supportedModels[model];
  }

  #tempfilePath() {
    const filename = `${randomUUID()}.tmp`;
    const tmpPath = process.env.STORAGE_DIR
      ? path.resolve(process.env.STORAGE_DIR, "tmp")
      : path.join(serverRoot, "storage/tmp");
    if (!fs.existsSync(tmpPath)) fs.mkdirSync(tmpPath, { recursive: true });
    return path.resolve(tmpPath, filename);
  }

  async #fetchWithHost(hostOverride: string | null = null) {
    try {
      const { pipeline, env } = await import("@xenova/transformers");
      if (!this.modelDownloaded) {
        if (hostOverride) {
          env.remoteHost = hostOverride;
          env.remotePathTemplate = "{model}/";
        }
        this.log(`Downloading ${this.model} from ${env.remoteHost}`);
      }
      return {
        pipeline: await pipeline("feature-extraction", this.model, {
          cache_dir: this.cacheDir,
          // Once the complete model directory exists in persistent storage,
          // avoid remote metadata probes. Restricted/proxied deployments can
          // otherwise fail a perfectly valid local model with `fetch failed`.
          local_files_only: this.modelDownloaded,
          ...(!this.modelDownloaded
            ? {
                // Show download progress if we need to download any files
                progress_callback: (data: {
                  file?: string;
                  progress?: number;
                }) => {
                  if (!data.hasOwnProperty("progress")) return;
                  console.log(
                    `\x1b[36m[NativeEmbedder - Downloading model]\x1b[0m ${
                      data.file
                    } ${Math.trunc(data.progress ?? 0)}%`
                  );
                },
              }
            : {}),
        }),
        retry: null,
        error: null,
      };
    } catch (error) {
      return {
        pipeline: null,
        retry: hostOverride === null ? this.#fallbackHost : null,
        error,
      };
    }
  }

  // This function will do a single fallback attempt (not recursive on purpose) to try to grab the embedder model on first embed
  // since at time, some clients cannot properly download the model from HF servers due to a number of reasons (IP, VPN, etc).
  // Given this model is critical and nobody reads the GitHub issues before submitting the bug, we get the same bug
  // report 20 times a day: https://github.com/Mintplex-Labs/anything-llm/issues/821
  // So to attempt to monkey-patch this we have a single fallback URL to help alleviate duplicate bug reports.
  async embedderClient() {
    const cached = NativeEmbedder.#pipelines.get(this.model);
    if (cached) return cached;
    const inflight = NativeEmbedder.#pipelinePromises.get(this.model);
    if (inflight) return inflight;

    const loadPromise = (async () => {
      if (!this.modelDownloaded)
        this.log(
          "The native embedding model has never been run and will be downloaded right now. Subsequent runs will be faster. (~23MB)"
        );

      let fetchResponse = await this.#fetchWithHost();
      if (fetchResponse.pipeline !== null) {
        this.modelDownloaded = true;
        NativeEmbedder.#pipelines.set(this.model, fetchResponse.pipeline);
        return fetchResponse.pipeline;
      }

      this.log(
        `Failed to download model from primary URL. Using fallback ${fetchResponse.retry}`
      );
      if (!!fetchResponse.retry)
        fetchResponse = await this.#fetchWithHost(fetchResponse.retry);
      if (fetchResponse.pipeline !== null) {
        this.modelDownloaded = true;
        NativeEmbedder.#pipelines.set(this.model, fetchResponse.pipeline);
        return fetchResponse.pipeline;
      }

      throw fetchResponse.error;
    })();

    NativeEmbedder.#pipelinePromises.set(this.model, loadPromise);
    try {
      return await loadPromise;
    } finally {
      NativeEmbedder.#pipelinePromises.delete(this.model);
    }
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

  /**
   * Embed a single text input.
   * @param {string|string[]} textInput - The text to embed.
   * @returns {Promise<Array<number>>} The embedded text.
   */
  async embedTextInput(textInput: string | string[]) {
    textInput = this.#applyQueryPrefix(textInput);
    const result = await this.embedChunks(
      Array.isArray(textInput) ? textInput : [textInput]
    );
    return result?.[0] || [];
  }

  // Spool completed batches to disk so ONNX inference and accumulated vectors do
  // not compete for memory while processing large documents.
  async embedChunks(textChunks: string[] = []): Promise<number[][] | null> {
    if (textChunks.length === 0) return null;
    const chunks: string[][] = toChunks(textChunks, this.maxConcurrentChunks);
    const pipeline = await this.embedderClient();
    const tmpFilePath = this.#tempfilePath();
    const file = await fs.promises.open(tmpFilePath, "wx");
    try {
      try {
        await file.writeFile("[");
        let wroteBatch = false;
        for (const [index, chunk] of chunks.entries()) {
          const tensor = await pipeline(chunk, {
            pooling: "mean",
            normalize: true,
          });
          if (!tensor.dims[0]) continue;
          if (wroteBatch) await file.writeFile(",");
          await file.writeFile(JSON.stringify(tensor.tolist()));
          wroteBatch = true;
          this.log(`Embedded Chunk Group ${index + 1} of ${chunks.length}`);
          reportEmbeddingProgress(
            Math.min((index + 1) * this.maxConcurrentChunks, textChunks.length),
            textChunks.length
          );
        }
        await file.writeFile("]");
      } finally {
        await file.close();
      }
      const batches: number[][][] = JSON.parse(
        await fs.promises.readFile(tmpFilePath, "utf8")
      );
      return batches.length ? batches.flat() : null;
    } finally {
      await fs.promises.rm(tmpFilePath, { force: true });
    }
  }
}

export { NativeEmbedder, modelFilesPresent };
