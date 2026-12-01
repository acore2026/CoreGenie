import type { Router } from "express";
import { registerAdminUserAndInviteEndpoints } from "./usersAndInvites.ts";
import { registerAdminWorkspaceEndpoints } from "./workspaces.ts";
import { registerAdminPreferencesAndKeysEndpoints } from "./preferencesAndKeys.ts";

function adminEndpoints(app: Router): void {
  if (!app) return;
  registerAdminUserAndInviteEndpoints(app);
  registerAdminWorkspaceEndpoints(app);
  registerAdminPreferencesAndKeysEndpoints(app);
}

export { adminEndpoints };
