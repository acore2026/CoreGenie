import { errorMessage } from "../../utils/errors/message.ts";

export interface ConnectionOptions {
  connectionString?: string | null;
  schema?: string | null;
}
export interface QueryResult {
  rows: unknown;
  count: number | null;
  error: string | null;
}

export abstract class SqlConnector<Client, Parameter = unknown> {
  private pending: Promise<Client> | null = null;

  protected abstract open(): Promise<Client>;
  protected abstract query(
    client: Client,
    sql: string,
    params: Parameter[]
  ): Promise<{ rows: unknown; count: number | null }>;
  protected abstract close(client: Client): Promise<unknown>;

  connect() {
    this.pending ??= this.open().catch((error) => {
      this.pending = null;
      throw error;
    });
    return this.pending;
  }

  async runQuery(sql = "", params: Parameter[] = []): Promise<QueryResult> {
    const opening = this.pending ?? this.open();
    this.pending = null;
    try {
      const client = await opening;
      try {
        return { ...(await this.query(client, sql, params)), error: null };
      } finally {
        await this.close(client);
      }
    } catch (error) {
      return { rows: [], count: 0, error: errorMessage(error) };
    }
  }

  async validateConnection() {
    const result = await this.runQuery("SELECT 1");
    return { success: result.error === null, error: result.error };
  }
}
