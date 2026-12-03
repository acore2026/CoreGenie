CREATE TABLE "tool_apps" (
  "id" TEXT PRIMARY KEY,
  "workspaceId" INTEGER NOT NULL REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "directory" TEXT NOT NULL,
  "ownerId" INTEGER,
  "preview" TEXT,
  "published" TEXT,
  "listing" JSONB,
  "draftListing" JSONB,
  "publishedAt" TIMESTAMP(3),
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "tool_apps_workspaceId_directory_key" ON "tool_apps"("workspaceId", "directory");
CREATE INDEX "tool_apps_published_idx" ON "tool_apps"("published");
