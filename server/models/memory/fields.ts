const VALID_SCOPES = ["workspace", "global"];
function toInt(v: unknown) {
  const n = Number(v);
  if (!Number.isInteger(n))
    throw new Error(`Expected integer, got ${JSON.stringify(v)}`);
  return n;
}

export const memoryFields = {
  VALID_SCOPES,
  validations: {
    id: (v: unknown) => toInt(v),
    userId: (v: unknown = null) =>
      v === null || v === undefined ? null : toInt(v),
    workspaceId: (v: unknown = null) =>
      v === null || v === undefined ? null : toInt(v),
    scope: (v = "workspace") => {
      if (!VALID_SCOPES.includes(v))
        throw new Error(`Invalid scope: ${JSON.stringify(v)}`);
      return v;
    },
    content: (v: string) => {
      if (typeof v !== "string" || v.trim().length === 0)
        throw new Error("Content must be a non-empty string");
      return v;
    },
  },
};
