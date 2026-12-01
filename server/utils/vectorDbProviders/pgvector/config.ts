export function tableName() {
  return process.env.PGVECTOR_TABLE_NAME || "anythingllm_vectors";
}

export function connectionString() {
  return process.env.PGVECTOR_CONNECTION_STRING;
}
