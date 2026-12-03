import type { CookieOptions } from "express";
import { record } from "../agent-system/message.ts";
import { z } from "zod";
import { typedHandler } from "../utils/http/typedHandler.ts";
import { errorMessage } from "../utils/errors/message.ts";
import type { Router, Request, Response, NextFunction } from "express";
import { randomBytes, createHash, timingSafeEqual } from "node:crypto";
import { oauthOnly, getConfig } from "../utils/idaas/config.ts";
import { requestOrigin } from "../utils/idaas/requestOrigin.ts";
import { resolveOAuthUser } from "../models/oauthUser.ts";
import { makeJWT, decodeJWT } from "../utils/http/index.ts";
import { User } from "../models/user.ts";
import prisma from "../utils/prisma/index.ts";
import { SystemSettings } from "../models/systemSettings.ts";

const COOKIE = "coregenie_oauth";
const LOGIN_TTL_MS = 30 * 60_000;
const HANDOFF_TTL_MS = 10 * 60_000;
const digest = (value: unknown) =>
  createHash("sha256")
    .update(String(value || ""))
    .digest();
const same = (a: string, b: string) => timingSafeEqual(digest(a), digest(b));
function safeReturnTo(value: unknown) {
  if (
    typeof value !== "string" ||
    !value.startsWith("/") ||
    /[\\\s]/.test(value) ||
    [...value].some((character) => character.charCodeAt(0) < 32)
  )
    return "/";
  try {
    const url = new URL(value, "https://local.invalid");
    if (
      url.origin !== "https://local.invalid" ||
      /^\/(api|login|register|oauth)(\/|$)/.test(url.pathname)
    )
      return "/";
    return url.pathname + url.search + url.hash;
  } catch {
    return "/";
  }
}

function oauthPolicy(request: Request, response: Response, next: NextFunction) {
  if (!oauthOnly()) return next();
  const path = request.path.toLowerCase().replace(/\/+$/, "");
  const blocked = [
    "/request-token",
    "/request-token/sso/simple",
    "/system/register",
    "/system/recover-account",
    "/system/reset-password",
    "/system/update-password",
  ];
  if (
    blocked.includes(path) ||
    (request.method === "POST" && /^\/invite\/[^/]+$/.test(path))
  )
    return response
      .status(403)
      .json({ success: false, valid: false, error: "请使用华为账号登录。" });
  if (path === "/system/public-registration")
    return response.status(request.method === "GET" ? 200 : 403).json({
      enabled: false,
      error: request.method === "GET" ? undefined : "当前使用华为账号登录。",
    });
  next();
}

interface LoginFlow {
  redirectUri: string;
  state: string;
  returnTo: string;
  expiresAt: number;
  used: boolean;
  verifier?: string;
  userId?: number;
}
interface Dependencies {
  enabled: typeof oauthOnly;
  config: typeof getConfig;
  fetch: typeof fetch;
  resolveUser: typeof resolveOAuthUser;
  prisma: Pick<typeof prisma, "users" | "oauth_sessions">;
  multiUser: typeof SystemSettings.isMultiUserMode;
  now: () => number;
}
function idaasEndpoints(app: Router, dependencies: Partial<Dependencies> = {}) {
  const enabled = dependencies.enabled || oauthOnly;
  const configFor = dependencies.config || getConfig;
  const fetchImpl = dependencies.fetch || global.fetch;
  const resolveUser = dependencies.resolveUser || resolveOAuthUser;
  const database = dependencies.prisma || prisma;
  const multiUser =
    dependencies.multiUser || (() => SystemSettings.isMultiUserMode());
  const now = dependencies.now || Date.now;
  const flows = new Map<string, LoginFlow>();
  const limits = new Map<string, { count: number; expiresAt: number }>();
  const cookieOptions = (origin: string): CookieOptions => ({
    httpOnly: true,
    sameSite: "lax",
    secure: origin.startsWith("https:"),
    path: "/api/auth/idaas",
  });
  function cleanup() {
    for (const [key, value] of flows)
      if (value.expiresAt <= now()) flows.delete(key);
    for (const [key, value] of limits)
      if (value.expiresAt <= now()) limits.delete(key);
  }
  function browserKey(req: Request) {
    return String(req.headers.cookie || "")
      .split(";")
      .map((x) => x.trim())
      .find((x) => x.startsWith(COOKIE + "="))
      ?.slice(COOKIE.length + 1);
  }
  function flowFor(req: Request) {
    const cookie = browserKey(req);
    return cookie ? flows.get(digest(cookie).toString("hex")) : null;
  }
  function guard(req: Request, res: Response) {
    res.set({ "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" });
    cleanup();
    if (!enabled()) {
      res.sendStatus(404);
      return null;
    }
    let config;
    try {
      config = configFor();
      if (!config) throw Error("Missing IDaaS configuration");
    } catch {
      res.status(503).json({ error: "统一登录暂时不可用，请联系管理员。" });
      return null;
    }
    const origin = requestOrigin(req, config.trustedProxies);
    if (!origin) {
      res.status(400).json({ error: "无法识别当前登录入口地址。" });
      return null;
    }
    const { clients, ...shared } = config;
    const client = clients.get(new URL(origin).hostname);
    if (!client) {
      res.status(403).json({ error: "此域名未配置华为账号登录。" });
      return null;
    }
    return {
      ...shared,
      ...client,
      origin,
      redirectUri: origin + "/api/auth/idaas/callback",
    };
  }
  const localRequest = (req: Request, origin: string) =>
    req.headers.origin === origin && req.headers["x-coregenie-oauth"] === "1";
  app.get("/auth/config", (_req: Request, res: Response) =>
    res
      .set("Cache-Control", "no-store")
      .json({ provider: enabled() ? "idaas" : "local" })
  );
  app.get("/auth/idaas/start", async (req: Request, res: Response) => {
    const config = guard(req, res);
    if (!config) return;
    try {
      if (!(await multiUser())) throw Error("Multi-user mode required");
      const ip = req.socket?.remoteAddress || "unknown";
      const rate = limits.get(ip) || { count: 0, expiresAt: now() + 60_000 };
      if (rate.count >= 30 || flows.size >= 1000)
        return res.status(429).send("请求过于频繁，请稍后重试。");
      rate.count++;
      limits.set(ip, rate);
      const browser = randomBytes(32).toString("hex");
      const state = randomBytes(32).toString("hex");
      const old = browserKey(req);
      if (old) flows.delete(digest(old).toString("hex"));
      const flow: LoginFlow = {
        state,
        redirectUri: config.redirectUri,
        returnTo: safeReturnTo(req.query.returnTo),
        expiresAt: now() + LOGIN_TTL_MS,
        used: false,
      };
      // Enable only when this IDaaS client has confirmed S256 support.
      if (config.pkce === true)
        flow.verifier = randomBytes(32).toString("base64url");
      flows.set(digest(browser).toString("hex"), flow);
      res.cookie(COOKIE, browser, {
        ...cookieOptions(config.origin),
        maxAge: LOGIN_TTL_MS,
      });
      const url = new URL(config.baseUrl + "/saaslogin1/oauth2/authorize");
      url.search = new URLSearchParams({
        client_id: config.clientId,
        response_type: "code",
        redirect_uri: flow.redirectUri,
        scope: "base.profile",
        display: "page",
        state,
      }).toString();
      if (flow.verifier) {
        url.searchParams.set(
          "code_challenge",
          digest(flow.verifier).toString("base64url")
        );
        url.searchParams.set("code_challenge_method", "S256");
      }
      res.redirect(303, url.href);
    } catch {
      res.redirect(303, "/login?oauthError=unavailable");
    }
  });
  async function post(
    config: { baseUrl: string },
    endpoint: string,
    body: Record<string, string>
  ) {
    const result = await fetchImpl(
      config.baseUrl + "/saaslogin1/oauth2/" + endpoint,
      {
        method: "POST",
        redirect: "error",
        headers: {
          "Content-Type": "application/json",
          "User-Agent": "Mozilla/5.0 CoreGenie",
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(15_000),
      }
    );
    const data: unknown = await result.json();
    if (!result.ok || !record(data) || data.error || data.errorCode)
      throw Error("IDAAS_REQUEST_FAILED");
    return data;
  }
  function rejectCallback(res: Response, reason: string) {
    console.warn("IDaaS callback rejected: " + reason);
    return res.redirect(303, "/login?oauthError=expired");
  }
  app.get("/auth/idaas/callback", async (req: Request, res: Response) => {
    const config = guard(req, res);
    if (!config) return;
    const flow = flowFor(req);
    if (!flow) return rejectCallback(res, "flow missing or expired");
    if (flow.redirectUri !== config.redirectUri)
      return rejectCallback(res, "origin mismatch");
    if (flow.used) return rejectCallback(res, "callback already used");
    if (
      typeof req.query.state !== "string" ||
      !same(flow.state, req.query.state)
    )
      return rejectCallback(res, "state mismatch");
    flow.used = true;
    try {
      if (
        req.query.error ||
        typeof req.query.code !== "string" ||
        !req.query.code
      )
        throw Error("AUTHORIZATION_FAILED");
      const token = await post(config, "accesstoken", {
        client_id: config.clientId,
        client_secret: config.clientSecret,
        redirect_uri: flow.redirectUri,
        grant_type: "authorization_code",
        code: req.query.code,
        ...(flow.verifier ? { code_verifier: flow.verifier } : {}),
      });
      if (typeof token.access_token !== "string" || !token.access_token)
        throw Error("INVALID_TOKEN");
      const profile = await post(config, "userinfo", {
        client_id: config.clientId,
        access_token: token.access_token,
        scope: "base.profile",
      });
      // Keep the original identity namespace across the two IDaaS clients.
      const user = await resolveUser(profile, {
        environment: config.environment,
        clientId: config.identityClientId,
        bindings: config.bindings,
      });
      if (!user) throw Error("INVALID_USER");
      flow.userId = user.id;
      flow.expiresAt = now() + HANDOFF_TTL_MS;
      // Keep the browser cookie alive for the full handoff window, even after
      // a long provider login.
      res.cookie(COOKIE, browserKey(req), {
        ...cookieOptions(config.origin),
        maxAge: HANDOFF_TTL_MS,
      });
      res.redirect(303, "/oauth/complete");
    } catch (error) {
      flows.delete(digest(browserKey(req)).toString("hex"));
      res.clearCookie(COOKIE, cookieOptions(config.origin));
      const reason =
        errorMessage(error) === "ACCOUNT_SUSPENDED" ? "suspended" : "failed";
      // Never log authorization codes, tokens, profiles, or provider response bodies.
      console.warn("IDaaS login failed: " + reason);
      res.redirect(303, "/login?oauthError=" + reason);
    }
  });
  app.post(
    "/auth/idaas/session",
    typedHandler({ params: z.object({}) }, async ({ raw: req }, res) => {
      const config = guard(req, res);
      if (!config) return;
      if (!localRequest(req, config.origin)) {
        console.warn(
          "IDaaS session rejected: invalid request origin or header"
        );
        return res.sendStatus(403);
      }
      const flow = flowFor(req);
      if (flow && flow.redirectUri !== config.redirectUri)
        return res.sendStatus(403);
      if (!flow?.userId) {
        console.warn(
          flow
            ? "IDaaS session rejected: callback incomplete"
            : "IDaaS session rejected: handoff missing, expired or consumed"
        );
        return res.status(401).json({ error: "登录已过期，请重新登录。" });
      }
      flows.delete(digest(browserKey(req)).toString("hex"));
      res.clearCookie(COOKIE, cookieOptions(config.origin));
      try {
        const user = await database.users.findUnique({
          where: { id: flow.userId },
        });
        if (!user || user.suspended) {
          console.warn("IDaaS session rejected: account missing or suspended");
          return res.sendStatus(403);
        }
        const sid = randomBytes(32).toString("hex");
        const expiresAt = new Date(now() + 8 * 60 * 60 * 1000);
        await database.oauth_sessions.deleteMany({
          where: { expiresAt: { lt: new Date(now()) } },
        });
        await database.oauth_sessions.create({
          data: { id: sid, userId: user.id, expiresAt },
        });
        const token = makeJWT(
          { id: user.id, username: user.username, authProvider: "idaas", sid },
          "8h"
        );
        res.json({
          valid: true,
          token,
          user: User.filterFields(user),
          returnTo: flow.returnTo,
        });
      } catch {
        console.warn("IDaaS session failed: unable to issue session");
        res.status(503).json({ error: "登录暂时不可用，请重试。" });
      }
    })
  );
  app.post(
    "/auth/idaas/logout",
    typedHandler({ params: z.object({}) }, async ({ raw: req }, res) => {
      const config = guard(req, res);
      if (!config) return;
      if (!localRequest(req, config.origin)) return res.sendStatus(403);
      const token = String(req.headers.authorization || "").replace(
        /^Bearer /,
        ""
      );
      const claims = decodeJWT(token);
      try {
        if (
          typeof claims.id === "number" &&
          claims.authProvider === "idaas" &&
          typeof claims.sid === "string"
        )
          await database.oauth_sessions.deleteMany({
            where: { id: claims.sid, userId: claims.id },
          });
        res.clearCookie(COOKIE, cookieOptions(config.origin));
        res.json({ success: true });
      } catch {
        res.sendStatus(503);
      }
    })
  );
}

export { idaasEndpoints, oauthPolicy, safeReturnTo };
