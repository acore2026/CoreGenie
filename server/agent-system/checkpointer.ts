let checkpointerPromise: ReturnType<typeof createCheckpointer> | null = null;
let customCheckpointerPromise: ReturnType<typeof createCheckpointer> | null =
  null;

function checkpointBackend() {
  return "postgresql";
}

function postgresConnectionString() {
  const connectionString =
    process.env.LANGGRAPH_CHECKPOINT_DATABASE_URL || process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error(
      "使用 PostgreSQL checkpointer 时必须设置 DATABASE_URL 或 LANGGRAPH_CHECKPOINT_DATABASE_URL。"
    );
  }
  return connectionString;
}

function postgresSchema(custom = false) {
  const schema = custom
    ? process.env.LANGGRAPH_CUSTOM_CHECKPOINT_SCHEMA || "langgraph_custom"
    : process.env.LANGGRAPH_CHECKPOINT_SCHEMA || "langgraph";
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(schema)) {
    throw new Error(`无效的 LangGraph PostgreSQL schema：${schema}`);
  }
  return schema;
}

async function createCheckpointer(custom = false) {
  const { PostgresSaver } =
    await import("@langchain/langgraph-checkpoint-postgres");
  const saver = PostgresSaver.fromConnString(postgresConnectionString(), {
    schema: postgresSchema(custom),
  });
  await saver.setup();
  return saver;
}

async function getCheckpointer() {
  if (!checkpointerPromise) {
    checkpointerPromise = createCheckpointer(false).catch((error) => {
      checkpointerPromise = null;
      throw error;
    });
  }
  return checkpointerPromise;
}

async function getCustomCheckpointer() {
  if (!customCheckpointerPromise) {
    customCheckpointerPromise = createCheckpointer(true).catch((error) => {
      customCheckpointerPromise = null;
      throw error;
    });
  }
  return customCheckpointerPromise;
}

async function deleteCheckpointThread(threadId: string | null | undefined) {
  if (!threadId) return;
  const savers = [await getCheckpointer()];
  if (customCheckpointerPromise) {
    savers.push(await getCustomCheckpointer());
  }
  await Promise.allSettled(
    savers.map((saver) => saver.deleteThread(String(threadId)))
  );
}

export {
  checkpointBackend,
  getCheckpointer,
  getCustomCheckpointer,
  deleteCheckpointThread,
  postgresSchema,
};
