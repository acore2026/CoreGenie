import type { Request, Response, NextFunction } from "express";
import { ApiKey } from "../../models/apiKeys.ts";
import { SystemSettings } from "../../models/systemSettings.ts";

async function validApiKey(
  request: Request,
  response: Response,
  next: NextFunction
) {
  const multiUserMode = await SystemSettings.isMultiUserMode();
  response.locals.multiUserMode = multiUserMode;

  const auth = request.header("Authorization");
  const bearerKey = auth ? auth.split(" ")[1] : null;
  if (!bearerKey) {
    response.status(403).json({
      error: "No valid api key found.",
    });
    return;
  }

  const apiKey = await ApiKey.get({ secret: bearerKey });
  if (!apiKey) {
    response.status(403).json({
      error: "No valid api key found.",
    });
    return;
  }

  response.locals.apiKey = apiKey;
  next();
}

export { validApiKey };
