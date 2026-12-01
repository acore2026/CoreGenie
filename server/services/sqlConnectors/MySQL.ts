import { SqlConnector, type ConnectionOptions } from "./connector.ts";
import mysql from "mysql2/promise";
import { ConnectionStringParser } from "./utils.ts";

type BindValues = Extract<
  Parameters<mysql.Connection["execute"]>[1],
  unknown[]
>;

export class MySQLConnector extends SqlConnector<
  mysql.Connection,
  BindValues[number]
> {
  readonly className = "MySQLConnector";
  readonly connectionString: string;
  readonly database_id?: string;
  constructor(config: ConnectionOptions = {}) {
    super();
    this.connectionString = config.connectionString || "";
    this.database_id = new ConnectionStringParser({ scheme: "mysql" }).parse(
      this.connectionString
    ).endpoint;
  }
  protected open() {
    return mysql.createConnection(this.connectionString);
  }
  protected async query(
    client: mysql.Connection,
    sql: string,
    params: BindValues
  ) {
    const [rows] = params.length
      ? await client.execute(sql, params)
      : await client.query(sql);
    return {
      rows,
      count: Array.isArray(rows) ? rows.length : rows.affectedRows,
    };
  }
  protected close(client: mysql.Connection) {
    return client.end();
  }
  getTablesSql() {
    return {
      query: `SELECT table_name FROM information_schema.tables WHERE table_schema = ?`,
      params: [this.database_id],
    };
  }

  getTableSchemaSql(table_name: string) {
    return {
      query: `SELECT COLUMN_NAME, COLUMN_TYPE, IS_NULLABLE, COLUMN_KEY, COLUMN_DEFAULT, EXTRA FROM information_schema.columns WHERE table_schema = ? AND table_name = ?`,
      params: [this.database_id, table_name],
    };
  }
}
