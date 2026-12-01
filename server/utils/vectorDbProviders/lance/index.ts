import { DocumentVectors } from "../../../models/vectors.ts";
import { sourceIdentifier } from "../../chats/index.ts";
import {
  VectorDatabase,
  type VectorRecord,
  type Metadata,
  type SearchOptions,
  type SimilarityRequest,
  type SearchResult,
} from "../base.ts";
import path from "node:path";
import * as lancedb from "@lancedb/lancedb";
import { serverRoot } from "../../paths.mts";
import { NativeEmbeddingReranker } from "../../EmbeddingRerankers/native/index.ts";

function idFilter(ids: string[]) {
  return (
    "id IN (" +
    ids.map((id) => "'" + id.replaceAll("'", "''") + "'").join(",") +
    ")"
  );
}
interface SearchRow extends Metadata {
  _distance: number;
  vector?: unknown;
}
export class LanceDb extends VectorDatabase {
  static #connection: Promise<lancedb.Connection> | null = null;

  get uri() {
    const basePath = !!process.env.STORAGE_DIR
      ? process.env.STORAGE_DIR
      : path.resolve(serverRoot, "storage");
    return path.resolve(basePath, "lancedb");
  }

  get name() {
    return "LanceDb";
  }

  async connect() {
    LanceDb.#connection ??= lancedb.connect(this.uri).catch((error) => {
      LanceDb.#connection = null;
      throw error;
    });
    return { client: await LanceDb.#connection };
  }

  async heartbeat() {
    await this.connect();
    return { heartbeat: Number(new Date()) };
  }

  async tables() {
    const { client } = await this.connect();
    return await client.tableNames();
  }

  async totalVectors() {
    const { client } = await this.connect();
    const tables = await client.tableNames();
    let count = 0;
    for (const tableName of tables) {
      const table = await client.openTable(tableName);
      count += await table.countRows();
    }
    return count;
  }

  async namespaceCount(_namespace: string) {
    const { client } = await this.connect();
    const exists = await this.namespaceExists(client, _namespace);
    if (!exists) return 0;

    const table = await client.openTable(_namespace);
    return (await table.countRows()) || 0;
  }

  async rerankedSimilarityResponse({
    client,
    namespace,
    query,
    queryVector,
    topN = 4,
    similarityThreshold = 0.25,
    filterIdentifiers = [],
  }: SearchOptions<lancedb.Connection> & { query: string }) {
    const reranker = new NativeEmbeddingReranker();
    const collection = await client.openTable(namespace);
    const totalEmbeddings = await this.namespaceCount(namespace);
    const result: SearchResult = {
      contextTexts: [],
      sourceDocuments: [],
      scores: [],
    };

    const searchLimit = Math.max(
      10,
      Math.min(50, Math.ceil(totalEmbeddings * 0.1))
    );
    const vectorSearchResults = await collection
      .vectorSearch(queryVector)
      .distanceType("cosine")
      .limit(searchLimit)
      .toArray();

    await reranker
      .rerank(
        query,
        vectorSearchResults.filter(
          (row): row is SearchRow => typeof row.text === "string"
        ),
        { topK: topN }
      )
      .then((rerankResults) => {
        rerankResults.forEach((item) => {
          if (this.distanceToSimilarity(item._distance) < similarityThreshold)
            return;
          const { vector: _, ...rest } = item;
          if (filterIdentifiers.includes(sourceIdentifier(rest))) {
            this.logger(
              "A source was filtered from context as it's parent document is pinned."
            );
            return;
          }
          const score =
            item?.rerank_score || this.distanceToSimilarity(item._distance);

          result.contextTexts.push(rest.text);
          result.sourceDocuments.push({
            ...rest,
            score,
          });
          result.scores.push(score);
        });
      })
      .catch((e) => {
        this.logger(e);
        this.logger("rerankedSimilarityResponse", e.message);
      });

    return result;
  }

  async similarityResponse({
    client,
    namespace,
    queryVector,
    similarityThreshold = 0.25,
    topN = 4,
    filterIdentifiers = [],
  }: SearchOptions<lancedb.Connection>) {
    const collection = await client.openTable(namespace);
    const result: SearchResult = {
      contextTexts: [],
      sourceDocuments: [],
      scores: [],
    };

    const response = await collection
      .vectorSearch(queryVector)
      .distanceType("cosine")
      .limit(topN)
      .toArray();

    response.forEach((item) => {
      if (this.distanceToSimilarity(item._distance) < similarityThreshold)
        return;
      const { vector: _, ...rest } = item;
      if (filterIdentifiers.includes(sourceIdentifier(rest))) {
        this.logger(
          "A source was filtered from context as it's parent document is pinned."
        );
        return;
      }

      result.contextTexts.push(rest.text);
      result.sourceDocuments.push({
        ...rest,
        score: this.distanceToSimilarity(item._distance),
      });
      result.scores.push(this.distanceToSimilarity(item._distance));
    });

    return result;
  }

  async namespace(client: lancedb.Connection, namespace: string) {
    if (!namespace) throw new Error("No namespace value provided.");
    const collection = await client.openTable(namespace).catch(() => null);
    if (!collection) return null;

    return {
      ...collection,
    };
  }

  async updateOrCreateCollection(
    client: lancedb.Connection,
    data: Record<string, unknown>[],
    namespace: string
  ) {
    const hasNamespace = await this.hasNamespace(namespace);
    if (hasNamespace) {
      const collection = await client.openTable(namespace);
      await collection.add(data);
      return true;
    }

    await client.createTable(namespace, data);
    return true;
  }

  async hasNamespace(namespace: string) {
    if (!namespace) return false;
    const { client } = await this.connect();
    const exists = await this.namespaceExists(client, namespace);
    return exists;
  }

  async namespaceExists(client: lancedb.Connection, namespace: string) {
    if (!namespace) throw new Error("No namespace value provided.");
    const collections = await client.tableNames();
    return collections.includes(namespace);
  }

  async deleteVectorsInNamespace(
    client: lancedb.Connection,
    namespace: string
  ) {
    await client.dropTable(namespace);
    return true;
  }

  async deleteDocumentFromNamespace(namespace: string, docId: string) {
    const { client } = await this.connect();
    const exists = await this.namespaceExists(client, namespace);
    if (!exists) {
      this.logger(
        `deleteDocumentFromNamespace - namespace ${namespace} does not exist.`
      );
      return;
    }

    const table = await client.openTable(namespace);
    const vectorIds = (await DocumentVectors.where({ docId })).map(
      (record) => record.vectorId
    );

    if (vectorIds.length === 0) return;
    await table.delete(idFilter(vectorIds));
    return true;
  }

  async getDocumentMetadata(namespace: string, docId: string) {
    const { client } = await this.connect();
    if (!(await this.namespaceExists(client, namespace))) return [];

    const vectorIds = (await DocumentVectors.where({ docId })).map(
      (record) => record.vectorId
    );
    if (!vectorIds.length) return [];

    const table = await client.openTable(namespace);
    const rows = await table.query().where(idFilter(vectorIds)).toArray();
    return rows.map(
      ({ vector: _vector, text: _text, ...metadata }) => metadata
    );
  }

  protected async insertRecords(namespace: string, records: VectorRecord[]) {
    const { client } = await this.connect();
    const rows = records.map(({ id, values, metadata }) => ({
      ...metadata,
      id,
      vector: values,
    }));
    await this.updateOrCreateCollection(client, rows, namespace);
  }

  protected async deleteRecordIds(namespace: string, ids: string[]) {
    const { client } = await this.connect();
    const table = await client.openTable(namespace);
    await table.delete(idFilter(ids));
  }

  async performSimilaritySearch({
    namespace = null,
    input = "",
    LLMConnector = null,
    similarityThreshold = 0.25,
    topN = 4,
    filterIdentifiers = [],
    rerank = false,
  }: SimilarityRequest) {
    if (!namespace || !input || !LLMConnector)
      throw new Error("Invalid request to performSimilaritySearch.");

    const { client } = await this.connect();
    if (!(await this.namespaceExists(client, namespace))) {
      return {
        contextTexts: [],
        sources: [],
        message: "Invalid query - no documents found for workspace!",
      };
    }

    const queryVector = await LLMConnector.embedTextInput(input);
    const result = rerank
      ? await this.rerankedSimilarityResponse({
          client,
          namespace,
          query: input,
          queryVector,
          similarityThreshold,
          topN,
          filterIdentifiers,
        })
      : await this.similarityResponse({
          client,
          namespace,
          queryVector,
          similarityThreshold,
          topN,
          filterIdentifiers,
        });

    const { contextTexts, sourceDocuments } = result;
    const sources = sourceDocuments;
    return {
      contextTexts,
      sources,
      message: false,
    };
  }

  async "namespace-stats"(reqBody: { namespace?: string } = {}) {
    const { namespace } = reqBody;
    if (!namespace) throw new Error("namespace required");
    const { client } = await this.connect();
    if (!(await this.namespaceExists(client, namespace)))
      throw new Error("Namespace by that name does not exist.");
    const stats = await this.namespace(client, namespace);
    return stats
      ? stats
      : { message: "No stats were able to be fetched from DB for namespace" };
  }

  async "delete-namespace"(reqBody: { namespace?: string } = {}) {
    const { namespace } = reqBody;
    if (!namespace) throw new Error("namespace required");
    const { client } = await this.connect();
    if (!(await this.namespaceExists(client, namespace)))
      throw new Error("Namespace by that name does not exist.");

    await this.deleteVectorsInNamespace(client, namespace);
    return {
      message: `Namespace ${namespace} was deleted.`,
    };
  }

  async reset() {
    const { client } = await this.connect();
    for (const table of await client.tableNames())
      await client.dropTable(table);
    return { reset: true };
  }
}
