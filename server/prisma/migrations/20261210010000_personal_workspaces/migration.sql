BEGIN;

ALTER TABLE "workspaces"
  ADD COLUMN "personalWorkspaceOwnerId" INTEGER,
  ADD CONSTRAINT "workspaces_personalWorkspaceOwnerId_fkey" FOREIGN KEY ("personalWorkspaceOwnerId")
    REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  ADD CONSTRAINT "workspaces_personal_workspace_private" CHECK
    ("personalWorkspaceOwnerId" IS NULL OR "accessMode" = 'private');
CREATE UNIQUE INDEX "workspaces_personalWorkspaceOwnerId_key" ON "workspaces"("personalWorkspaceOwnerId");

WITH owners AS (
  SELECT "id", left(coalesce(nullif(btrim("displayName"), ''), nullif(btrim("username"), ''), '用户' || "id"), 120) AS label
  FROM "users"
  WHERE "suspended" = 0
), renamed_studios AS (
  UPDATE "workspaces" AS w
  SET "name" = owners.label || '的个人工具创作', "lastUpdatedAt" = CURRENT_TIMESTAMP
  FROM owners
  WHERE w."toolStudioOwnerKey" = 'user:' || owners."id"
    AND w."name" = '个人工具创作'
), added AS (
  INSERT INTO "workspaces" ("name", "slug", "accessMode", "chatMode", "personalWorkspaceOwnerId", "lastUpdatedAt")
  SELECT label || '的个人工作区', 'personal-' || gen_random_uuid(), 'private', 'automatic', "id", CURRENT_TIMESTAMP
  FROM owners
  RETURNING "id", "name", "personalWorkspaceOwnerId"
), memberships AS (
  INSERT INTO "workspace_users" ("workspace_id", "user_id", "lastUpdatedAt")
  SELECT "id", "personalWorkspaceOwnerId", CURRENT_TIMESTAMP FROM added
)
INSERT INTO "event_logs" ("event", "userId", "metadata")
SELECT 'workspace_created', "personalWorkspaceOwnerId", json_build_object('workspaceId', "id", 'workspaceName', "name")::text
FROM added;

COMMIT;
