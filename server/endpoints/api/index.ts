import type { Router } from "express";
import { useSwagger } from "../../swagger/utils.ts";
import { apiAdminEndpoints } from "./admin/index.ts";
import { apiAuthEndpoints } from "./auth/index.ts";
import { apiDocumentEndpoints } from "./document/index.ts";
import { apiSystemEndpoints } from "./system/index.ts";
import { apiWorkspaceEndpoints } from "./workspace/index.ts";
import { apiWorkspaceThreadEndpoints } from "./workspaceThread/index.ts";
import { apiUserManagementEndpoints } from "./userManagement/index.ts";
import { apiOpenAICompatibleEndpoints } from "./openai/index.ts";
import { apiAgentEndpoints } from "./agents/index.ts";
import { apiWorkspaceFileEndpoints } from "../workspaceFiles.ts";

// All endpoints must be documented and pass through the validApiKey Middleware.
// How to JSDoc an endpoint
// https://www.npmjs.com/package/swagger-autogen#openapi-3x
function developerEndpoints(app: Router, router: Router) {
  if (!router) return;
  useSwagger(app);
  apiAuthEndpoints(router);
  apiAdminEndpoints(router);
  apiSystemEndpoints(router);
  apiWorkspaceEndpoints(router);
  apiDocumentEndpoints(router);
  apiWorkspaceThreadEndpoints(router);
  apiUserManagementEndpoints(router);
  apiOpenAICompatibleEndpoints(router);
  apiAgentEndpoints(router);
  apiWorkspaceFileEndpoints(router);
}

export { developerEndpoints };
