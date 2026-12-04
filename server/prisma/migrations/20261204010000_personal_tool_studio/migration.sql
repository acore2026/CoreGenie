ALTER TABLE "workspaces"
  ADD COLUMN "toolStudioOwnerKey" TEXT,
  ADD COLUMN "pinnedAgentId" INTEGER,
  ADD CONSTRAINT "workspaces_tool_studio_private" CHECK
    ("toolStudioOwnerKey" IS NULL OR ("accessMode" = 'private' AND "pinnedAgentId" IS NOT NULL));
CREATE UNIQUE INDEX "workspaces_toolStudioOwnerKey_key" ON "workspaces"("toolStudioOwnerKey");
