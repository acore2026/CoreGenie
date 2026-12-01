// No administrator override: shared files are removable only by their uploader.
// Ownerless legacy files are writable only in a single-user installation.
function canDeleteGlobalDocument(
  document: { createdBy: number | null } | null,
  userId: number | null,
  multiUserMode = true
) {
  if (!document) return false;
  if (userId !== null && Number.isInteger(userId) && userId > 0)
    return document.createdBy === userId;
  return multiUserMode === false && document.createdBy == null;
}

export { canDeleteGlobalDocument };
