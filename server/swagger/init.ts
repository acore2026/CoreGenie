import { serverRoot } from "../utils/paths.mts";
import autogen from "swagger-autogen";
import { record } from "../agent-system/message.ts";
const swaggerAutogen = autogen({ openapi: "3.0.0" });
import fs from "node:fs";
import path from "node:path";

const doc = {
  info: {
    version: "1.0.0",
    title: "AnythingLLM Developer API",
    description:
      "API endpoints that enable programmatic reading, writing, and updating of your AnythingLLM instance. UI supplied by Swagger.io.",
  },
  // Swagger-autogen does not allow us to use relative paths as these will resolve to
  // http:///api in the openapi.json file, so we need to monkey-patch this post-generation.
  host: "/api",
  schemes: ["http"],
  securityDefinitions: {
    BearerAuth: {
      type: "http",
      scheme: "bearer",
      bearerFormat: "JWT",
    },
  },
  security: [{ BearerAuth: [] }],
  definitions: {
    InvalidAPIKey: {
      message: "Invalid API Key",
    },
  },
};

const outputFile = path.resolve(serverRoot, "swagger", "./openapi.json");
const endpointsFiles = [
  "../endpoints/api/auth/index.ts",
  "../endpoints/api/admin/index.ts",
  "../endpoints/api/document/index.ts",
  "../endpoints/api/workspace/index.ts",
  "../endpoints/api/system/index.ts",
  "../endpoints/api/workspaceThread/index.ts",
  "../endpoints/api/userManagement/index.ts",
  "../endpoints/api/openai/index.ts",
];

swaggerAutogen(
  outputFile,
  endpointsFiles.map((file) => path.resolve(serverRoot, "swagger", file)),
  doc
).then((result) => {
  if (
    !result ||
    !result.success ||
    !record(result.data) ||
    !record(result.data.paths)
  )
    throw new Error("Unable to generate Swagger specification.");
  const data = result.data;
  for (const endpoint of Object.values(result.data.paths)) {
    if (!record(endpoint)) continue;
    for (const method of ["get", "post", "delete"]) {
      const operation = endpoint[method];
      if (record(operation))
        operation.parameters = Array.isArray(operation.parameters)
          ? operation.parameters.filter(
              (arg: unknown) => !record(arg) || arg.name !== "Authorization"
            )
          : [];
    }
  }
  const openApiSpec = {
    ...data,
    servers: [
      {
        url: "/api",
      },
    ],
  };
  fs.writeFileSync(outputFile, JSON.stringify(openApiSpec, null, 2), {
    encoding: "utf-8",
    flag: "w",
  });
  console.log(`Swagger-autogen:  \x1b[32mPatched servers.url ✔\x1b[0m`);
});
