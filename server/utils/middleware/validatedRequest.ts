import type { Request, Response, NextFunction } from "express";
import bcrypt from "bcryptjs";
import { validOAuthSession } from "../idaas/sessions.ts";
import { oauthOnly } from "../idaas/config.ts";
import { SystemSettings } from "../../models/systemSettings.ts";
import { User } from "../../models/user.ts";
import { EncryptionManager } from "../EncryptionManager/index.js";
import { decodeJWT } from "../http/index.ts";
import { UserMetaCache } from "../userLocale.ts";
const EncryptionMgr = new EncryptionManager();

async function validatedRequest(
  request: Request,
  response: Response,
  next: NextFunction
) {
  const multiUserMode = await SystemSettings.isMultiUserMode();
  if (oauthOnly() && !multiUserMode)
    return response.status(503).json({ error: "统一登录需要启用多用户模式。" });
  response.locals.multiUserMode = multiUserMode;
  if (multiUserMode)
    return await validateMultiUserRequest(request, response, next);

  // When in development passthrough auth token for ease of development.
  // Or if the user simply did not set an Auth token or JWT Secret
  if (
    process.env.NODE_ENV === "development" ||
    !process.env.AUTH_TOKEN ||
    !process.env.JWT_SECRET
  ) {
    UserMetaCache.setFromRequest(request);
    next();
    return;
  }

  if (!process.env.AUTH_TOKEN) {
    response.status(401).json({
      error: "You need to set an AUTH_TOKEN environment variable.",
    });
    return;
  }

  const auth = request.header("Authorization");
  const token = auth ? auth.split(" ")[1] : null;

  if (!token) {
    response.status(401).json({
      error: "No auth token found.",
    });
    return;
  }

  const { p } = decodeJWT(token);

  if (typeof p !== "string" || !/\w{32}:\w{32}/.test(p)) {
    response.status(401).json({
      error: "Token expired or failed validation.",
    });
    return;
  }

  // Since the blame of this comment we have been encrypting the `p` property of JWTs with the persistent
  // encryptionManager PEM's. This prevents us from storing the `p` unencrypted in the JWT itself, which could
  // be unsafe. As a consequence, existing JWTs with invalid `p` values that do not match the regex
  // in ln:44 will be marked invalid so they can be logged out and forced to log back in and obtain an encrypted token.
  // This kind of methodology only applies to single-user password mode.
  const password = EncryptionMgr.decrypt(p);
  if (
    password === null ||
    !bcrypt.compareSync(password, bcrypt.hashSync(process.env.AUTH_TOKEN, 10))
  ) {
    response.status(401).json({
      error: "Invalid auth credentials.",
    });
    return;
  }

  UserMetaCache.setFromRequest(request);
  next();
}

async function validateMultiUserRequest(
  request: Request,
  response: Response,
  next: NextFunction
) {
  const auth = request.header("Authorization");
  const token = auth ? auth.split(" ")[1] : null;

  if (!token) {
    response.status(401).json({
      error: "No auth token found.",
    });
    return;
  }

  const valid = decodeJWT(token);
  if (!valid || !valid.id || !(await validOAuthSession(valid))) {
    response.status(401).json({
      error: "Invalid auth token.",
    });
    return;
  }

  const user = await User.get({ id: valid.id });
  if (!user) {
    response.status(401).json({
      error: "Invalid auth for user.",
    });
    return;
  }

  if (user.suspended) {
    response.status(401).json({
      error: "User is suspended from system",
    });
    return;
  }

  response.locals.user = user;
  UserMetaCache.setFromRequest(request, user.id);
  next();
}

export { validatedRequest };
