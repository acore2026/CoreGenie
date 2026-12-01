import fs from "node:fs";
import type { Router } from "express";
import { serverRoot } from "../utils/paths.mts";
import { swaggerLogoScript } from "./branding.ts";
import path from "node:path";
import swaggerUi from "swagger-ui-express";
const asset = (name: string) => path.join(serverRoot, "swagger", name);
function readSpec() {
  return JSON.parse(fs.readFileSync(asset("openapi.json"), "utf8"));
}

function faviconUrl() {
  return process.env.NODE_ENV === "production"
    ? "/coregenie-mark.svg"
    : "http://localhost:3000/coregenie-mark.svg";
}

function useSwagger(app: Router) {
  if (process.env.DISABLE_SWAGGER_DOCS === "true") {
    console.log(
      `\x1b[33m[SWAGGER DISABLED]\x1b[0m Swagger documentation is disabled via DISABLE_SWAGGER_DOCS environment variable.`
    );
    return;
  }
  app.use("/api/docs", swaggerUi.serve);
  const options = {
    customCss: [
      fs.readFileSync(asset("index.css")),
      fs.readFileSync(asset("dark-swagger.css")),
    ].join("\n\n\n"),
    customJsStr: swaggerLogoScript(process.env.NODE_ENV !== "production"),
    customSiteTitle: "AnythingLLM Developer API Documentation",
    customfavIcon: faviconUrl(),
  };

  if (process.env.NODE_ENV === "production") {
    const swaggerDocument = readSpec();
    app.get("/api/docs", swaggerUi.setup(swaggerDocument, options));
  } else {
    // we regenerate the html page only in development mode to ensure it is up-to-date when the code is hot-reloaded.
    app.get("/api/docs", async (_, response) => {
      // #swagger.ignore = true
      const swaggerDocument = readSpec();
      return response.send(swaggerUi.generateHTML(swaggerDocument, options));
    });
  }
}

export { faviconUrl, useSwagger };
