import { SqlConnector, type ConnectionOptions } from "./connector.ts";
import pg from "pg";

export class PostgresSQLConnector extends SqlConnector<pg.Client> {
  readonly className = "PostgresSQLConnector";
  readonly connectionString: string | undefined;
  readonly schema: string;
  constructor(config: ConnectionOptions = {}) {
    super();
    this.connectionString = config.connectionString ?? undefined;
    this.schema = config.schema || "public";
  }
  protected async open() {
    const client = new pg.Client({ connectionString: this.connectionString });
    await client.connect();
    return client;
  }
  protected async query(client: pg.Client, sql: string, params: unknown[]) {
    const result = await client.query(sql, params);
    return { rows: result.rows, count: result.rowCount };
  }
  protected close(client: pg.Client) {
    return client.end();
  }
  getTablesSql() {
    return {
      query: `SELECT * FROM pg_catalog.pg_tables WHERE schemaname = $1`,
      params: [this.schema],
    };
  }

  getTableSchemaSql(table_name: string) {
    return {
      query: `SELECT column_name, data_type, character_maximum_length, column_default, is_nullable FROM INFORMATION_SCHEMA.COLUMNS WHERE table_name = $1 AND table_schema = $2`,
      params: [table_name, this.schema],
    };
  }
}
