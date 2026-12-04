export function resultFileTitle(description: unknown, filename: string) {
  const label = typeof description === "string" ? description.trim() : "";
  // Older result payloads may contain this placeholder as their description.
  return label && label !== "历史附件（未填写说明）" ? label : filename;
}
