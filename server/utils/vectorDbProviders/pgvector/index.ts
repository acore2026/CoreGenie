import { tableName, connectionString } from "./config.ts";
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
import pgsql from "pg";
import type { Client } from "pg";
import { errorMessage } from "../../errors/message.ts";
export class PGVector extends VectorDatabase {
  get name() {
    return "PGVector";
  }

  connectionTimeout = 30_000;
  // Possible for this to be a user-configurable option in the future.
  // Will require a handler per operator to ensure scores are normalized.
  operator = {
    l2: "<->",
    innerProduct: "<#>",
    cosine: "<=>",
    l1: "<+>",
    hamming: "<~>",
    jaccard: "<%>",
  };
  getTablesSql =
    "SELECT * FROM pg_catalog.pg_tables WHERE schemaname = 'public'";
  getEmbeddingTableSchemaSql =
    "SELECT column_name,data_type FROM information_schema.columns WHERE table_name = $1";
  createExtensionSql = "CREATE EXTENSION IF NOT EXISTS vector;";

  static tableName = tableName;

  static quotedTable() {
    return '"' + PGVector.tableName().replaceAll('"', '""') + '"';
  }

  static connectionString = connectionString;

  createTableSql(dimensions: number) {
    return `CREATE TABLE IF NOT EXISTS ${PGVector.quotedTable()} (id UUID PRIMARY KEY, namespace TEXT, embedding vector(${Number(dimensions)}), metadata JSONB, created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP)`;
  }

  sanitizeForJsonb(value: unknown): unknown {
    // Fast path for null/undefined and primitives that do not need changes
    if (value === null || value === undefined) return value;

    // Strings: strip NUL and unsafe C0 control characters except common whitespace
    if (typeof value === "string") {
      // Build a sanitized string by excluding C0 control characters except
      // horizontal tab (9), line feed (10), and carriage return (13).
      let sanitized = "";
      for (let i = 0; i < value.length; i++) {
        const code = value.charCodeAt(i);
        if (code === 9 || code === 10 || code === 13 || code >= 0x20) {
          sanitized += value[i];
        }
      }
      return sanitized;
    }

    // Arrays: sanitize each element
    if (Array.isArray(value)) {
      return value.map((item) => this.sanitizeForJsonb(item));
    }

    // Dates: keep as ISO string
    if (value instanceof Date) {
      return value.toISOString();
    }

    // Objects: sanitize each property value
    if (typeof value === "object") {
      const result: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(value)) {
        result[k] = this.sanitizeForJsonb(v);
      }
      return result;
    }

    // Numbers, booleans, etc.
    return value;
  }

  client(connectionString: string | null = null) {
    return new pgsql.Client({
      connectionString: connectionString || PGVector.connectionString(),
      connectionTimeoutMillis: this.connectionTimeout,
    });
  }

  async validateExistingEmbeddingTableSchema(
    pgClient: Client,
    tableName: string
  ) {
    const result = await pgClient.query(this.getEmbeddingTableSchemaSql, [
      tableName,
    ]);

    // Minimum expected schema for an embedding table.
    // Extra columns are allowed but the minimum exact columns are required
    // to be present in the table.
    const expectedSchema = [
      {
        column_name: "id",
        expected: "uuid",
        validation: function (dataType: string) {
          return dataType.toLowerCase() === this.expected;
        },
      },
      {
        column_name: "namespace",
        expected: "text",
        validation: function (dataType: string) {
          return dataType.toLowerCase() === this.expected;
        },
      },
      {
        column_name: "embedding",
        expected: "vector",
        validation: function (dataType: string) {
          return !!dataType;
        },
      }, // just check if it exists
      {
        column_name: "metadata",
        expected: "jsonb",
        validation: function (dataType: string) {
          return dataType.toLowerCase() === this.expected;
        },
      },
      {
        column_name: "created_at",
        expected: "timestamp",
        validation: function (dataType: string) {
          return dataType.toLowerCase().includes(this.expected);
        },
      },
    ];

    if (result.rows.length === 0)
      throw new Error(
        `The table '${tableName}' was found but does not contain any columns or cannot be accessed by role. It cannot be used as an embedding table in AnythingLLM.`
      );

    for (const rowDef of expectedSchema) {
      const column = result.rows.find(
        (c) => c.column_name === rowDef.column_name
      );
      if (!column)
        throw new Error(
          `The column '${rowDef.column_name}' was expected but not found in the table '${tableName}'.`
        );
      if (!rowDef.validation(column.data_type))
        throw new Error(
          `Invalid data type for column: '${column.column_name}'. Got '${column.data_type}' but expected '${rowDef.expected}'`
        );
    }

    this.logger(
      `✅ The pgvector table '${tableName}' was found and meets the minimum expected schema for an embedding table.`
    );
    return true;
  }

  static async validateConnection({
    connectionString,
    tableName,
  }: {
    connectionString?: string | null;
    tableName?: string | null;
  }) {
    if (!connectionString) throw new Error("No connection string provided");
    const instance = new PGVector();
    const client = instance.client(connectionString);
    try {
      await client.connect();
      const tables = await client.query(instance.getTablesSql);
      if (tableName && tables.rows.some((row) => row.tablename === tableName))
        await instance.validateExistingEmbeddingTableSchema(client, tableName);
      return { error: null, success: true };
    } catch (error) {
      return { error: errorMessage(error), success: false };
    } finally {
      await client.end();
    }
  }

  async testConnectionToDB() {
    let pgClient;
    try {
      pgClient = await this.connect();
      await pgClient.query(this.getTablesSql);
      return { error: null, success: true };
    } catch (err) {
      return { error: errorMessage(err), success: false };
    } finally {
      await pgClient?.end();
    }
  }

  async connect() {
    if (!PGVector.connectionString())
      throw new Error("No connection string provided");
    if (!PGVector.tableName()) throw new Error("No table name provided");

    const client = this.client();
    await client.connect();
    return client;
  }

  async heartbeat() {
    return this.testConnectionToDB();
  }

  async dbTableExists() {
    let connection = null;
    try {
      connection = await this.connect();
      const tables = await connection.query(this.getTablesSql);
      if (tables.rows.length === 0) return false;
      const tableExists = tables.rows.some(
        (row) => row.tablename === PGVector.tableName()
      );
      return !!tableExists;
    } catch {
      return false;
    } finally {
      if (connection) await connection.end();
    }
  }

  async totalVectors() {
    if (!(await this.dbTableExists())) return 0;
    let connection = null;
    try {
      connection = await this.connect();
      const result = await connection.query(
        `SELECT COUNT(id) FROM ${PGVector.quotedTable()}`
      );
      return Number(result.rows[0].count);
    } catch {
      return 0;
    } finally {
      if (connection) await connection.end();
    }
  }

  // Distance for cosine is just the distance for pgvector.

  async namespaceCount(namespace: string) {
    if (!(await this.dbTableExists())) return 0;
    let connection = null;
    try {
      connection = await this.connect();
      const result = await connection.query(
        `SELECT COUNT(id) FROM ${PGVector.quotedTable()} WHERE namespace = $1`,
        [namespace]
      );
      return Number(result.rows[0].count);
    } catch {
      return 0;
    } finally {
      if (connection) await connection.end();
    }
  }

  async similarityResponse({
    client,
    namespace,
    queryVector,
    similarityThreshold = 0.25,
    topN = 4,
    filterIdentifiers = [],
  }: SearchOptions<Client>) {
    const result: SearchResult = {
      contextTexts: [],
      sourceDocuments: [],
      scores: [],
    };

    const embedding = `[${queryVector.map(Number).join(",")}]`;
    const response = await client.query(
      `SELECT embedding ${this.operator.cosine} $1 AS _distance, metadata FROM ${PGVector.quotedTable()} WHERE namespace = $2 ORDER BY _distance ASC LIMIT $3`,
      [embedding, namespace, topN]
    );
    response.rows.forEach((item) => {
      if (this.distanceToSimilarity(item._distance) < similarityThreshold)
        return;
      if (filterIdentifiers.includes(sourceIdentifier(item.metadata))) {
        this.logger(
          "A source was filtered from context as it's parent document is pinned."
        );
        return;
      }

      result.contextTexts.push(item.metadata.text);
      result.sourceDocuments.push({
        ...item.metadata,
        score: this.distanceToSimilarity(item._distance),
      });
      result.scores.push(this.distanceToSimilarity(item._distance));
    });

    return result;
  }

  normalizeVector(vector: number[]) {
    const magnitude = Math.sqrt(
      vector.reduce((sum, val) => sum + val * val, 0)
    );
    if (magnitude === 0) return vector; // Avoid division by zero
    return vector.map((val) => val / magnitude);
  }

  async updateOrCreateCollection({
    connection,
    submissions,
    namespace,
    dimensions = 384,
  }: {
    connection: Client;
    submissions: { id: string; vector: number[]; metadata: Metadata }[];
    namespace: string;
    dimensions?: number;
  }) {
    await this.createTableIfNotExists(connection, dimensions);
    this.logger(`Updating or creating collection ${namespace}`);

    try {
      // Create a transaction of all inserts
      await connection.query(`BEGIN`);
      for (const submission of submissions) {
        const embedding = `[${submission.vector.map(Number).join(",")}]`; // stringify the vector for pgvector
        const sanitizedMetadata = this.sanitizeForJsonb(submission.metadata);
        await connection.query(
          `INSERT INTO ${PGVector.quotedTable()} (id, namespace, embedding, metadata) VALUES ($1, $2, $3, $4)`,
          [submission.id, namespace, embedding, sanitizedMetadata]
        );
      }
      this.logger(`Committing ${submissions.length} vectors to ${namespace}`);
      await connection.query(`COMMIT`);
    } catch (err) {
      this.logger(
        `Rolling back ${submissions.length} vectors to ${namespace}`,
        err
      );
      await connection.query(`ROLLBACK`);
      throw err;
    }
    return true;
  }

  async createTableIfNotExists(connection: Client, dimensions = 384) {
    this.logger(`Creating embedding table with ${dimensions} dimensions`);
    await connection.query(this.createExtensionSql);
    await connection.query(this.createTableSql(dimensions));
    return true;
  }

  async namespace(connection: Client, namespace: string) {
    if (!namespace) throw new Error("No namespace provided");
    const result = await connection.query(
      `SELECT COUNT(id) FROM ${PGVector.quotedTable()} WHERE namespace = $1`,
      [namespace]
    );
    return { name: namespace, vectorCount: result.rows[0].count };
  }

  async hasNamespace(namespace: string) {
    if (!namespace) throw new Error("No namespace provided");
    let connection = null;
    try {
      connection = await this.connect();
      return await this.namespaceExists(connection, namespace);
    } catch {
      return false;
    } finally {
      if (connection) await connection.end();
    }
  }

  async namespaceExists(connection: Client, namespace: string) {
    if (!namespace) throw new Error("No namespace provided");
    const result = await connection.query(
      `SELECT COUNT(id) FROM ${PGVector.quotedTable()} WHERE namespace = $1 LIMIT 1`,
      [namespace]
    );
    return result.rows[0].count > 0;
  }

  async deleteVectorsInNamespace(connection: Client, namespace: string) {
    if (!namespace) throw new Error("No namespace provided");
    await connection.query(
      `DELETE FROM ${PGVector.quotedTable()} WHERE namespace = $1`,
      [namespace]
    );
    return true;
  }

  protected async insertRecords(namespace: string, records: VectorRecord[]) {
    const connection = await this.connect();
    try {
      await this.updateOrCreateCollection({
        connection,
        namespace,
        submissions: records.map(({ id, values, metadata }) => ({
          id,
          vector: values,
          metadata,
        })),
        dimensions: records[0].values.length,
      });
    } finally {
      await connection.end();
    }
  }

  protected async deleteRecordIds(namespace: string, ids: string[]) {
    const connection = await this.connect();
    try {
      await connection.query(
        `DELETE FROM ${PGVector.quotedTable()} WHERE namespace = $1 AND id = ANY($2::uuid[])`,
        [namespace, ids]
      );
    } finally {
      await connection.end();
    }
  }

  async deleteDocumentFromNamespace(namespace: string, docId: string) {
    if (!namespace) throw new Error("No namespace provided");
    if (!docId) throw new Error("No docId provided");

    let connection = null;
    try {
      connection = await this.connect();
      const exists = await this.namespaceExists(connection, namespace);
      if (!exists)
        throw new Error(
          `PGVector:deleteDocumentFromNamespace - namespace ${namespace} does not exist.`
        );

      const vectorIds = (await DocumentVectors.where({ docId })).map(
        (record) => record.vectorId
      );
      if (vectorIds.length === 0) return;

      await connection.query(
        `DELETE FROM ${PGVector.quotedTable()} WHERE namespace = $1 AND id = ANY($2::uuid[])`,
        [namespace, vectorIds]
      );
      this.logger(
        `Deleted ${vectorIds.length} vectors from namespace ${namespace}`
      );
      return true;
    } catch (err) {
      this.logger(
        `Error deleting document from namespace ${namespace}: ${errorMessage(err)}`
      );
      return false;
    } finally {
      if (connection) await connection.end();
    }
  }

  async performSimilaritySearch({
    namespace = null,
    input = "",
    LLMConnector = null,
    similarityThreshold = 0.25,
    topN = 4,
    filterIdentifiers = [],
  }: SimilarityRequest) {
    let connection = null;
    if (!namespace || !input || !LLMConnector)
      throw new Error("Invalid request to performSimilaritySearch.");

    try {
      connection = await this.connect();
      const exists = await this.namespaceExists(connection, namespace);
      if (!exists) {
        this.logger(
          `The namespace ${namespace} does not exist or has no vectors. Returning empty results.`
        );
        return {
          contextTexts: [],
          sources: [],
          message: null,
        };
      }

      const queryVector = await LLMConnector.embedTextInput(input);
      const result = await this.similarityResponse({
        client: connection,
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
    } catch (err) {
      return {
        error: errorMessage(err),
        message: errorMessage(err),
        contextTexts: [],
        sources: [],
        success: false,
      };
    } finally {
      if (connection) await connection.end();
    }
  }

  async "namespace-stats"(reqBody: { namespace?: string } = {}) {
    const { namespace } = reqBody;
    if (!namespace) throw new Error("namespace required");
    if (!(await this.dbTableExists()))
      return { message: "No table found in database" };

    let connection = null;
    try {
      connection = await this.connect();
      if (!(await this.namespaceExists(connection, namespace)))
        throw new Error("Namespace by that name does not exist.");
      const stats = await this.namespace(connection, namespace);
      return stats
        ? stats
        : { message: "No stats were able to be fetched from DB for namespace" };
    } catch (err) {
      return {
        message: `Error fetching stats for namespace ${namespace}: ${errorMessage(err)}`,
      };
    } finally {
      if (connection) await connection.end();
    }
  }

  async "delete-namespace"(reqBody: { namespace?: string } = {}) {
    const { namespace } = reqBody;
    if (!namespace) throw new Error("No namespace provided");

    let connection = null;
    try {
      const existingCount = await this.namespaceCount(namespace);
      if (existingCount === 0)
        return {
          message: `Namespace ${namespace} does not exist or has no vectors.`,
        };

      connection = await this.connect();
      await this.deleteVectorsInNamespace(connection, namespace);
      return {
        message: `Namespace ${namespace} was deleted along with ${existingCount} vectors.`,
      };
    } catch (err) {
      return {
        message: `Error deleting namespace ${namespace}: ${errorMessage(err)}`,
      };
    } finally {
      if (connection) await connection.end();
    }
  }

  async reset() {
    let connection = null;
    try {
      connection = await this.connect();
      await connection.query(`DROP TABLE IF EXISTS ${PGVector.quotedTable()}`);
      return { reset: true };
    } catch {
      return { reset: false };
    } finally {
      if (connection) await connection.end();
    }
  }
}
