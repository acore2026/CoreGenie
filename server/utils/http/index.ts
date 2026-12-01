import "../boot/environment.ts";
import type { Request, Response } from "express";
import type { SignOptions } from "jsonwebtoken";
import JWT from "jsonwebtoken";
import { jsonrepair } from "jsonrepair";
import extract from "extract-json-from-string";
import { oauthOnly } from "../idaas/config.ts";
import { User } from "../../models/user.ts";
import { validOAuthSession } from "../idaas/sessions.ts";

export interface SessionClaims {
  id?: number | null;
  username?: string | null;
  p?: string | null;
  authProvider?: string;
  sid?: string;
  [key: string]: unknown;
}
function reqBody(request: Pick<Request, "body">) {
  return typeof request.body === "string"
    ? JSON.parse(request.body)
    : request.body;
}

function queryParams(request: Pick<Request, "query">) {
  return request.query;
}

/**
 * Creates a JWT with the given info and expiry
 * @param {object} info - The info to include in the JWT
 * @param {string} expiry - The expiry time for the JWT (default: 30 days)
 * @returns {string} The JWT
 */
function makeJWT(info: object = {}, expiry: string | number = "30d") {
  if (!process.env.JWT_SECRET)
    throw new Error("Cannot create JWT as JWT_SECRET is unset.");
  return JWT.sign(info, process.env.JWT_SECRET, {
    expiresIn: expiry as SignOptions["expiresIn"],
  });
}

/**
 * Gets the user from the session
 * Note: Only valid for multi-user mode
 * as single-user mode with password is not a "user"
 * @param {import("express").Request} request - The request object
 * @param {import("express").Response} response - The response object
 * @returns {Promise<import("@prisma/client").users | null>} The user
 */
async function userFromSession(
  request: Request,
  response: Response | null = null
): Promise<Awaited<ReturnType<typeof User.get>>> {
  if (!!response && !!response.locals?.user) {
    return response.locals.user;
  }

  const auth = request.header("Authorization");
  const token = auth ? auth.split(" ")[1] : null;

  if (!token) {
    return null;
  }

  const valid = decodeJWT(token);
  if (!valid || !valid.id) {
    return null;
  }

  if (!(await validOAuthSession(valid))) return null;

  const user = await User.get({ id: valid.id });
  return user?.suspended ? null : user;
}

function decodeJWT(jwtToken: string): SessionClaims {
  try {
    if (!process.env.JWT_SECRET) throw new Error("JWT secret is unset.");
    const claims = JWT.verify(jwtToken, process.env.JWT_SECRET);
    if (typeof claims === "string") return { id: null, p: null };
    if (oauthOnly() && claims.authProvider !== "idaas")
      return { id: null, p: null };
    return claims;
  } catch {}
  return { p: null, id: null, username: null };
}

function multiUserMode(response: Response): boolean | undefined {
  return response?.locals?.multiUserMode;
}

function parseAuthHeader(
  headerValue: string | null = null,
  apiKey: string | null = null
) {
  if (headerValue === null || apiKey === null) return {};
  if (headerValue === "Authorization")
    return { Authorization: `Bearer ${apiKey}` };
  return { [headerValue]: apiKey };
}

/** @param {string|null} jsonString @param {unknown} fallback @returns {unknown} */
function safeJsonParse(
  jsonString: string | null | undefined,
  fallback: unknown = null
): unknown {
  if (jsonString == null) return fallback;

  try {
    return JSON.parse(jsonString);
  } catch {}

  if (jsonString?.startsWith("[") || jsonString?.startsWith("{")) {
    try {
      const repairedJson = jsonrepair(jsonString);
      return JSON.parse(repairedJson);
    } catch {}
  }

  try {
    return extract(jsonString)?.[0] || fallback;
  } catch {}

  return fallback;
}

function isValidUrl(urlString = "") {
  try {
    const url = new URL(urlString);
    if (!["http:", "https:"].includes(url.protocol)) return false;
    return true;
  } catch {}
  return false;
}

function toValidNumber<T = null>(
  number: unknown = null,
  fallback: T | null = null
) {
  if (isNaN(Number(number))) return fallback;
  return Number(number);
}

/**
 * Decode HTML entities from a string.
 * The DMR response is encoded with HTML entities, so we need to decode them
 * so we can parse the JSON and report the progress percentage.
 * @param {string} str - The string to decode.
 * @returns {string} The decoded string.
 */
function decodeHtmlEntities(str: string) {
  return str
    .replace(/&#34;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

export {
  reqBody,
  multiUserMode,
  queryParams,
  makeJWT,
  decodeJWT,
  userFromSession,
  parseAuthHeader,
  safeJsonParse,
  isValidUrl,
  toValidNumber,
  decodeHtmlEntities,
};
