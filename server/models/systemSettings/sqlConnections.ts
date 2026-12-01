import slugify from "slugify";
import { ConnectionStringParser } from "../../services/sqlConnectors/utils.js";
import { safeJsonParse } from "../../utils/http/index.ts";
export function mergeConnections(
  existingConnections: unknown = [],
  updates: unknown = []
) {
  if (!Array.isArray(existingConnections) || !Array.isArray(updates))
    throw new Error("SQL connections must be arrays.");
  const connectionsMap = new Map(
    existingConnections.map((conn) => [conn.database_id, conn])
  );

  for (const update of updates) {
    const {
      action,
      database_id,
      originalDatabaseId,
      connectionString,
      engine,
      schema,
    } = update;

    switch (action) {
      case "remove": {
        connectionsMap.delete(database_id);
        break;
      }
      case "update": {
        if (!connectionString) continue;
        const newId = slugify(database_id);

        // Verify original connection exists
        if (!connectionsMap.has(originalDatabaseId)) {
          console.warn(
            `[mergeConnections] Update skipped: Original connection "${originalDatabaseId}" not found`
          );
          break;
        }

        // Check for name conflict (excluding the one being updated)
        if (newId !== originalDatabaseId && connectionsMap.has(newId)) {
          console.warn(
            `[mergeConnections] Update skipped: New name "${newId}" conflicts with existing connection`
          );
          break;
        }

        // Remove old and add updated connection
        connectionsMap.delete(originalDatabaseId);
        connectionsMap.set(newId, {
          engine,
          database_id: newId,
          connectionString,
          ...(schema && { schema }),
        });
        break;
      }

      case "add": {
        if (!connectionString) continue;
        const slugifiedId = slugify(database_id);

        // Skip if already exists
        if (connectionsMap.has(slugifiedId)) {
          console.warn(
            `[mergeConnections] Add skipped: Connection "${slugifiedId}" already exists`
          );
          break;
        }

        connectionsMap.set(slugifiedId, {
          engine,
          database_id: slugifiedId,
          connectionString,
          ...(schema && { schema }),
        });
        break;
      }

      default: {
        if (!action) continue;
        throw new Error("SQL connection update contains an invalid action.");
      }
    }
  }

  return Array.from(connectionsMap.values());
}

export function parseConnections(encoded: string | null) {
  const values = safeJsonParse(encoded, []);
  if (!Array.isArray(values)) return [];
  return values.map((conn) => {
    let scheme = conn.engine;
    if (scheme === "sql-server") scheme = "mssql";
    if (scheme === "postgresql") scheme = "postgres";
    const parser = new ConnectionStringParser({ scheme });

    const parsed = parser.parse(conn.connectionString);
    return {
      ...conn,
      username: parsed.username,
      password: parsed.password,
      host: parsed.hosts?.[0]?.host,
      port: parsed.hosts?.[0]?.port,
      database: parsed.endpoint,
      scheme: parsed.scheme,
    };
  });
}
