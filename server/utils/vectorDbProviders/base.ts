import { randomUUID } from "node:crypto";
import { DocumentVectors } from "../../models/vectors.ts";
import { errorMessage } from "../errors/message.ts";
import { cachedVectorInformation, storeVectorResult } from "../files/index.ts";
import { toChunks } from "../helpers/embeddingChunks.ts";
import { getEmbeddingEngineSelection } from "../helpers/embeddingEngine.ts";
import { TextSplitter } from "../TextSplitter/index.ts";

export interface Metadata {
  text: string;
  title?: string;
  published?: string;
  [key: string]: unknown;
}
export interface VectorRecord {
  id: string;
  values: number[];
  metadata: Metadata;
}
export interface SimilarityRequest {
  namespace?: string | null;
  input?: string;
  LLMConnector?: { embedTextInput(input: string): Promise<number[]> } | null;
  similarityThreshold?: number;
  topN?: number;
  filterIdentifiers?: string[];
  rerank?: boolean;
}
export interface SearchOptions<Client> {
  client: Client;
  namespace: string;
  queryVector: number[];
  similarityThreshold?: number;
  topN?: number;
  filterIdentifiers?: string[];
}
export interface SearchResult {
  contextTexts: string[];
  sourceDocuments: Metadata[];
  scores: number[];
}
interface DocumentInput {
  docId: string;
  pageContent?: string;
  title?: string;
  published?: string;
  [key: string]: unknown;
}

function isCachedVector(value: unknown): value is VectorRecord {
  return (
    !!value &&
    typeof value === "object" &&
    "values" in value &&
    Array.isArray(value.values) &&
    value.values.length > 0 &&
    value.values.every((n) => typeof n === "number") &&
    "metadata" in value &&
    !!value.metadata &&
    typeof value.metadata === "object" &&
    "text" in value.metadata &&
    typeof value.metadata.text === "string"
  );
}

async function cachedVectors(filename: string | null) {
  const cached = await cachedVectorInformation(filename);
  if (
    typeof cached !== "object" ||
    !cached.exists ||
    !Array.isArray(cached.chunks)
  )
    return null;
  const chunks: unknown[] = cached.chunks.flat();
  if (!chunks.length || !chunks.every(isCachedVector)) return null;
  return chunks.map(({ values, metadata }) => {
    const { id: _id, ...source } = metadata;
    return { id: randomUUID(), values, metadata: source };
  });
}

async function embedDocument(
  pageContent: string,
  metadata: Omit<DocumentInput, "docId" | "pageContent">
) {
  const { SystemSettings } = await import("../../models/systemSettings.ts");
  const engine = getEmbeddingEngineSelection();
  const size = await SystemSettings.getValueOrFallback({
    label: "text_splitter_chunk_size",
  });
  const overlap = await SystemSettings.getValueOrFallback(
    { label: "text_splitter_chunk_overlap" },
    20
  );
  const splitter = new TextSplitter({
    chunkSize: TextSplitter.determineMaxChunkSize(
      size,
      engine.embeddingMaxChunkLength
    ),
    chunkOverlap: Number(overlap),
    chunkHeaderMeta: TextSplitter.buildHeaderMeta(metadata),
    chunkPrefix:
      "embeddingPrefix" in engine && typeof engine.embeddingPrefix === "string"
        ? engine.embeddingPrefix
        : undefined,
  });
  const texts = await splitter.splitText(pageContent);
  const embeddings = await engine.embedChunks(texts);
  if (!embeddings?.length || embeddings.length !== texts.length)
    throw new Error(
      "Could not embed document chunks! This document will not be recorded."
    );
  return embeddings.map((values, i) => ({
    id: randomUUID(),
    values,
    metadata: { ...metadata, text: texts[i] },
  }));
}

export abstract class VectorDatabase {
  abstract get name(): string;
  protected abstract insertRecords(
    namespace: string,
    records: VectorRecord[]
  ): Promise<void>;
  protected abstract deleteRecordIds(
    namespace: string,
    ids: string[]
  ): Promise<void>;

  logger(message: unknown, ...args: unknown[]) {
    console.log(`\x1b[36m[VectorDB::${this.name}]\x1b[0m ${message}`, ...args);
  }

  distanceToSimilarity(distance: unknown = null) {
    if (typeof distance !== "number") return 0;
    return distance >= 1 ? 1 : 1 - Math.abs(distance);
  }

  async addDocumentToNamespace(
    namespace: string,
    document: DocumentInput,
    filename: string | null = null,
    skipCache = false
  ) {
    try {
      const { docId, pageContent, ...metadata } = document;
      if (!pageContent || !docId)
        throw new Error("A document ID and text are required.");
      const cached = skipCache ? null : await cachedVectors(filename);
      const records = cached ?? (await embedDocument(pageContent, metadata));
      await this.insertRecords(namespace, records);
      const mapping = await DocumentVectors.bulkInsert(
        records.map((record) => ({ docId, vectorId: record.id }))
      );
      if (mapping?.documentsInserted !== records.length) {
        await this.deleteRecordIds(
          namespace,
          records.map((record) => record.id)
        );
        throw new Error("Could not save document vector IDs.");
      }
      if (!cached && filename) {
        try {
          await storeVectorResult(toChunks(records, 500), filename);
        } catch (error) {
          this.logger("Could not cache document vectors:", errorMessage(error));
        }
      }
      return { vectorized: true, error: null };
    } catch (error) {
      this.logger("addDocumentToNamespace", errorMessage(error));
      return { vectorized: false, error: errorMessage(error) };
    }
  }
}
