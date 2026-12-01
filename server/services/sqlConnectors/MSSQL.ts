import { SqlConnector, type ConnectionOptions } from "./connector.ts";
import mssql from "mssql";
import { ConnectionStringParser } from "./utils.ts";

export class MSSQLConnector extends SqlConnector<mssql.ConnectionPool> {
  readonly className = "MSSQLConnector";
  readonly connectionString: string;
  readonly database_id?: string;
  readonly connectionConfig: mssql.config;
  constructor(config: ConnectionOptions = {}) {
    super();
    this.connectionString = config.connectionString || "";
    const parsed = new ConnectionStringParser({ scheme: "mssql" }).parse(
      this.connectionString
    );
    this.database_id = parsed.endpoint;
    const address = parsed.hosts?.[0];
    if (!address) throw new Error("A database host is required.");
    this.connectionConfig = {
      user: parsed.username,
      password: parsed.password,
      database: parsed.endpoint,
      server: address.host,
      port: address.port,
      pool: { max: 10, min: 0, idleTimeoutMillis: 30000 },
      options: {
        encrypt: parsed.options?.encrypt === "true",
        trustServerCertificate: true,
      },
    };
  }
  protected open() {
    return new mssql.ConnectionPool(this.connectionConfig).connect();
  }
  protected async query(
    client: mssql.ConnectionPool,
    sql: string,
    params: unknown[]
  ) {
    const request = client.request();
    params.forEach((value, index) => request.input(`p${index}`, value));
    const result = await request.query(sql);
    return {
      rows: result.recordset,
      count: result.rowsAffected.reduce((sum, a) => sum + a, 0),
    };
  }
  protected close(client: mssql.ConnectionPool) {
    return client.close();
  }
  getTablesSql() {
    return `SELECT name FROM sysobjects WHERE xtype='U';`;
  }

  getTableSchemaSql(table_name: string) {
    return {
      query: `SELECT COLUMN_NAME, COLUMN_DEFAULT, IS_NULLABLE, DATA_TYPE FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_NAME = @p0`,
      params: [table_name],
    };
  }
}
