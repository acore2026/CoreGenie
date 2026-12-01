import type { ConnectionOptions } from "./connector.ts";
import { MySQLConnector } from "./MySQL.ts";
import { PostgresSQLConnector } from "./Postgresql.ts";
import { MSSQLConnector } from "./MSSQL.ts";
import { SystemSettings } from "../../models/systemSettings.ts";
import { safeJsonParse } from "../../utils/http/index.ts";

export function getDBClient(
  identifier = "",
  connectionConfig: ConnectionOptions = {}
) {
  switch (identifier) {
    case "mysql":
      return new MySQLConnector(connectionConfig);
    case "postgresql":
      return new PostgresSQLConnector(connectionConfig);
    case "sql-server":
      return new MSSQLConnector(connectionConfig);
    default:
      throw new Error(
        `There is no supported database connector for ${identifier}`
      );
  }
}

/**
 * Lists all of the known database connection that can be used by the agent.
 * @returns {Promise<[SQLConnection]>}
 */
export async function listSQLConnections() {
  return safeJsonParse(
    (await SystemSettings.get({ label: "agent_sql_connections" }))?.value,
    []
  );
}

/**
 * Validates a SQL connection by attempting to connect and run a simple query
 * @param {SQLEngine} identifier - The SQL engine type
 * @param {object} connectionConfig - The connection configuration
 * @returns {Promise<{success: boolean, error: string|null}>}
 */
export async function validateConnection(
  identifier = "",
  connectionConfig: ConnectionOptions = {}
) {
  try {
    const client = getDBClient(identifier, connectionConfig);
    return await client.validateConnection();
  } catch {
    console.log(`Failed to connect to ${identifier} database.`);
    return {
      success: false,
      error: `Unable to connect to ${identifier}. Please verify your connection details.`,
    };
  }
}
