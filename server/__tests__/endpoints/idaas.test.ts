import { BlockList } from "node:net";
import { afterEach, describe, expect, test, vi } from "vitest";

vi.mock("../../utils/prisma/index.ts", () => ({
  __esModule: true,
  default: {},
}));
vi.mock("../../models/systemSettings.ts", () => ({ SystemSettings: {} }));
vi.mock("../../utils/http/index.ts", () => ({
  reqBody: (request) => request.body,
  makeJWT: vi.fn((claims) => JSON.stringify(claims)),
  decodeJWT: vi.fn((token) => {
    try {
      return JSON.parse(token);
    } catch {
      return {};
    }
  }),
}));
const { idaasEndpoints, oauthPolicy, safeReturnTo } =
  await import("../../endpoints/idaas.ts");

function fixture(options = {}) {
  let time = 1000;
  const routes = {};
  const config = {
    clients: new Map([
      [
        "genie.example.test",
        { clientId: "client", clientSecret: "private-secret" },
      ],
      [
        "campus.example.test",
        { clientId: "second", clientSecret: "second-secret" },
      ],
    ]),
    identityClientId: "client",
    environment: "production",
    baseUrl: "https://uniportal.huawei.com",
  };
  const db = {
    users: {
      findUnique: vi.fn(async () => ({
        id: 7,
        username: "opaque",
        displayName: "张三",
        oauthSubject: "private-id",
      })),
    },
    oauth_sessions: { create: vi.fn(), deleteMany: vi.fn() },
  };
  const fetch = vi.fn(async (url) => ({
    ok: true,
    json: async () =>
      url.endsWith("accesstoken")
        ? { access_token: "secret-token" }
        : { uuid: "u", displayNameCn: "张三" },
  }));
  const resolveUser = vi.fn(async () => ({ id: 7 }));
  idaasEndpoints(
    {
      get: (p, h) => (routes["GET " + p] = h),
      post: (p, h) => (routes["POST " + p] = h),
    },
    {
      enabled: () => true,
      config: () => config,
      prisma: db,
      fetch,
      resolveUser,
      multiUser: async () => true,
      now: () => time,
      ...options,
    }
  );
  function response() {
    return {
      statusCode: 200,
      headers: {},
      set(value) {
        Object.assign(this.headers, value);
        return this;
      },
      status(code) {
        this.statusCode = code;
        return this;
      },
      send(body) {
        this.body = body;
        return this;
      },
      json(body) {
        this.body = body;
        return this;
      },
      sendStatus(code) {
        this.statusCode = code;
        return this;
      },
      cookie(name, value, opts) {
        this.cookie = name + "=" + value;
        this.cookieOptions = opts;
      },
      clearCookie() {},
      redirect(code, url) {
        this.statusCode = code;
        this.location = url;
      },
    };
  }
  async function call(method, path, req = {}) {
    const res = response();
    await routes[method + " " + path](
      {
        query: {},
        socket: { remoteAddress: "127.0.0.1", encrypted: true },
        ...req,
        headers: { host: "genie.example.test", ...req.headers },
      },
      res
    );
    return res;
  }
  async function start(request = {}) {
    const res = await call("GET", "/auth/idaas/start", {
      query: { returnTo: "/workspace/research" },
      ...request,
    });
    return {
      cookie: res.cookie,
      state: new URL(res.location).searchParams.get("state"),
      res,
    };
  }
  async function callback(s, request = {}) {
    return call("GET", "/auth/idaas/callback", {
      ...request,
      headers: { ...request.headers, cookie: s.cookie },
      query: { state: s.state, code: "single-code" },
    });
  }
  const headers = (s) => ({
    cookie: s.cookie,
    origin: "https://genie.example.test",
    "x-coregenie-oauth": "1",
  });
  return {
    call,
    start,
    callback,
    headers,
    db,
    fetch,
    resolveUser,
    config,
    advance: (ms) => (time += ms),
    response,
  };
}

describe("IDaaS login", () => {
  afterEach(() => {
    delete process.env.COREGENIE_AUTH_MODE;
    vi.restoreAllMocks();
  });
  test("local deployment advertises local auth and cannot start OAuth", async () => {
    const f = fixture({ enabled: () => false });
    expect((await f.call("GET", "/auth/config")).body.provider).toBe("local");
    expect((await f.call("GET", "/auth/idaas/start")).statusCode).toBe(404);
  });
  test("backend code exchange keeps tokens out of redirects, consumes browser-bound handoff once", async () => {
    const f = fixture();
    const s = await f.start();
    expect(s.res.cookieOptions).toMatchObject({
      httpOnly: true,
      secure: true,
      sameSite: "lax",
    });
    const done = await f.callback(s);
    expect(done.location).toBe("/oauth/complete");
    expect(JSON.parse(f.fetch.mock.calls[0][1].body)).toMatchObject({
      client_id: "client",
      client_secret: "private-secret",
      code: "single-code",
      redirect_uri: "https://genie.example.test/api/auth/idaas/callback",
    });
    expect(JSON.parse(f.fetch.mock.calls[1][1].body)).toEqual({
      client_id: "client",
      access_token: "secret-token",
      scope: "base.profile",
    });
    const response = await f.call("POST", "/auth/idaas/session", {
      headers: f.headers(s),
    });
    expect(response.body.user).toMatchObject({
      displayName: "张三",
      authProvider: "idaas",
    });
    expect(response.body.user.oauthSubject).toBeUndefined();
    expect(response.body.returnTo).toBe("/workspace/research");
    expect(response.body.token).not.toContain("secret-token");
    expect(f.db.oauth_sessions.create).toHaveBeenCalledTimes(1);
    expect(
      (await f.call("POST", "/auth/idaas/session", { headers: f.headers(s) }))
        .statusCode
    ).toBe(401);
    expect((await f.callback(s)).location).toContain("expired");
    expect(f.fetch).toHaveBeenCalledTimes(2);
  });
  test("keeps concurrent logins bound to their public scheme, host and port", async () => {
    const f = fixture();
    const host = "campus.example.test:646";
    const origin = "http://" + host;
    const campus = {
      headers: { host },
      socket: { remoteAddress: "127.0.0.1" },
    };
    const [s, other] = await Promise.all([f.start(campus), f.start()]);
    const callbackUrl = origin + "/api/auth/idaas/callback";
    expect(new URL(s.res.location).searchParams.get("redirect_uri")).toBe(
      callbackUrl
    );
    expect(new URL(s.res.location).searchParams.get("client_id")).toBe(
      "second"
    );
    expect(new URL(other.res.location).searchParams.get("client_id")).toBe(
      "client"
    );
    expect(s.res.cookieOptions.secure).toBe(false);
    for (const wrong of [
      {},
      { ...campus, headers: { host: "campus.example.test" } },
      { headers: { host } },
    ]) {
      expect((await f.callback(s, wrong)).location).toContain("expired");
    }
    expect(f.fetch).not.toHaveBeenCalled();
    expect((await f.callback(s, campus)).location).toBe("/oauth/complete");
    expect(JSON.parse(f.fetch.mock.calls[0][1].body)).toMatchObject({
      client_id: "second",
      client_secret: "second-secret",
      redirect_uri: callbackUrl,
    });
    expect(JSON.parse(f.fetch.mock.calls[1][1].body).client_id).toBe("second");
    expect(
      (await f.call("POST", "/auth/idaas/session", { headers: f.headers(s) }))
        .statusCode
    ).toBe(403);
    const headers = { ...f.headers(s), host, origin };
    const session = await f.call("POST", "/auth/idaas/session", {
      ...campus,
      headers,
    });
    expect(session.body.valid).toBe(true);
    const logout = {
      ...headers,
      authorization: "Bearer " + session.body.token,
    };
    f.db.oauth_sessions.deleteMany.mockClear();
    expect(
      (
        await f.call("POST", "/auth/idaas/logout", {
          ...campus,
          headers: { ...logout, origin: "https://genie.example.test" },
        })
      ).statusCode
    ).toBe(403);
    expect(f.db.oauth_sessions.deleteMany).not.toHaveBeenCalled();
    expect(
      (
        await f.call("POST", "/auth/idaas/logout", {
          ...campus,
          headers: logout,
        })
      ).body.success
    ).toBe(true);
    expect((await f.callback(other)).location).toBe("/oauth/complete");
    const identityConfigs = f.resolveUser.mock.calls.map(([, cfg]) => cfg);
    expect(identityConfigs[0].clientId).toBe("client");
    expect(identityConfigs[1]).toEqual(identityConfigs[0]);
  });
  test("uses forwarded origin headers only from the configured proxy peer", async () => {
    const f = fixture();
    const trusted = new BlockList();
    trusted.addAddress("192.0.2.1");
    f.config.trustedProxies = trusted;
    const headers = {
      host: "internal:3001",
      "x-forwarded-host": "campus.example.test",
      "x-forwarded-proto": "https",
      "x-forwarded-port": "646",
    };
    const proxy = { headers, socket: { remoteAddress: "::ffff:192.0.2.1" } };
    const s = await f.start(proxy);
    const uri = "https://campus.example.test:646/api/auth/idaas/callback";
    expect(new URL(s.res.location).searchParams.get("redirect_uri")).toBe(uri);
    expect(s.res.cookieOptions.secure).toBe(true);
    expect((await f.callback(s, proxy)).location).toBe("/oauth/complete");
    expect(JSON.parse(f.fetch.mock.calls[0][1].body).redirect_uri).toBe(uri);
    const direct = await f.call("GET", "/auth/idaas/start", {
      headers,
      socket: { remoteAddress: "192.0.2.2" },
    });
    expect(direct.statusCode).toBe(403);
    expect(direct.location).toBeUndefined();
    for (const bad of [
      { "x-forwarded-host": "a.test,b.test" },
      { "x-forwarded-proto": "https,http" },
      { "x-forwarded-port": "65536" },
      { "x-forwarded-host": "campus.example.test:80" },
    ]) {
      const res = await f.call("GET", "/auth/idaas/start", {
        ...proxy,
        headers: { ...headers, ...bad },
      });
      expect(res.statusCode).toBe(400);
      expect(res.location).toBeUndefined();
    }
  });
  test.each([
    "genie.example.test.evil.test",
    "campus.example.test.",
    "127.0.0.1",
  ])("rejects unconfigured host %s for all OAuth operations", async (host) => {
    const f = fixture();
    for (const [method, action] of [
      ["GET", "start"],
      ["GET", "callback"],
      ["POST", "session"],
      ["POST", "logout"],
    ]) {
      const res = await f.call(method, "/auth/idaas/" + action, {
        headers: { host },
      });
      expect(res.statusCode).toBe(403);
      expect(res.location).toBeUndefined();
    }
    expect(f.fetch).not.toHaveBeenCalled();
  });
  test.each([
    undefined,
    "app.test/path",
    "app.test@other.test",
    "app.test:99999",
  ])("rejects malformed or absent Host %s before redirecting", async (host) => {
    const f = fixture();
    const res = await f.call("GET", "/auth/idaas/start", { headers: { host } });
    expect(res.statusCode).toBe(400);
    expect(res.location).toBeUndefined();
  });
  test("rejects wrong browser, wrong state, expiry and cross-origin handoff", async () => {
    const f = fixture();
    const s = await f.start();
    expect(
      (await f.callback({ ...s, cookie: "different" })).location
    ).toContain("expired");
    expect((await f.callback({ ...s, state: "wrong" })).location).toContain(
      "expired"
    );
    expect(f.fetch).not.toHaveBeenCalled();
    await f.callback(s);
    expect(
      (
        await f.call("POST", "/auth/idaas/session", {
          headers: { ...f.headers(s), origin: "https://evil.test" },
        })
      ).statusCode
    ).toBe(403);
    f.advance(600_000);
    expect(
      (await f.call("POST", "/auth/idaas/session", { headers: f.headers(s) }))
        .statusCode
    ).toBe(401);
    const s2 = await f.start();
    f.advance(1_800_000);
    expect((await f.callback(s2)).location).toContain("expired");
  });
  test.each([300_001, 599_999])(
    "allows a slow handoff after %i ms and renews the cookie after a long login",
    async (delay) => {
      const f = fixture();
      const s = await f.start();
      expect(s.res.cookieOptions.maxAge).toBe(1_800_000);
      f.advance(1_799_999);
      const callback = await f.callback(s);
      expect(callback.location).toBe("/oauth/complete");
      expect(callback.cookie).toBe(s.cookie);
      expect(callback.cookieOptions).toMatchObject({
        httpOnly: true,
        secure: true,
        sameSite: "lax",
        path: "/api/auth/idaas",
        maxAge: 600_000,
      });
      f.advance(delay);
      const response = await f.call("POST", "/auth/idaas/session", {
        headers: f.headers(s),
      });
      expect(response.statusCode).toBe(200);
      expect(response.body.valid).toBe(true);
      expect(f.db.oauth_sessions.create).toHaveBeenCalledTimes(1);
      expect(
        (
          await f.call("POST", "/auth/idaas/session", {
            headers: f.headers(s),
          })
        ).statusCode
      ).toBe(401);
    }
  );
  test("logs fixed rejection reasons while keeping login responses generic", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const f = fixture();
    const s = await f.start();
    const exchange = () =>
      f.call("POST", "/auth/idaas/session", { headers: f.headers(s) });

    expect((await exchange()).statusCode).toBe(401);
    expect((await f.callback({ ...s, state: "private-state" })).location).toBe(
      "/login?oauthError=expired"
    );
    expect((await f.callback(s)).location).toBe("/oauth/complete");
    expect((await f.callback(s)).location).toBe("/login?oauthError=expired");
    f.advance(600_000);
    expect((await exchange()).body).toEqual({
      error: "登录已过期，请重新登录。",
    });
    expect((await f.callback(s)).location).toBe("/login?oauthError=expired");
    expect(warn.mock.calls).toEqual([
      ["IDaaS session rejected: callback incomplete"],
      ["IDaaS callback rejected: state mismatch"],
      ["IDaaS callback rejected: callback already used"],
      ["IDaaS session rejected: handoff missing, expired or consumed"],
      ["IDaaS callback rejected: flow missing or expired"],
    ]);
    expect(f.db.oauth_sessions.create).not.toHaveBeenCalled();
  });
  test("denies suspended users and provider errors without revealing responses", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const f = fixture({
      resolveUser: async () => {
        throw Error("ACCOUNT_SUSPENDED");
      },
    });
    expect((await f.callback(await f.start())).location).toBe(
      "/login?oauthError=suspended"
    );
    const g = fixture({
      fetch: async () => ({
        ok: true,
        json: async () => ({
          errorCode: "E_10003",
          errorDesc: "private-secret",
        }),
      }),
    });
    expect((await g.callback(await g.start())).location).toBe(
      "/login?oauthError=failed"
    );
    expect(g.resolveUser).not.toHaveBeenCalled();
  });
  test("logout revokes only the authenticated session", async () => {
    const f = fixture();
    const s = await f.start();
    await f.callback(s);
    const r = await f.call("POST", "/auth/idaas/session", {
      headers: f.headers(s),
    });
    await f.call("POST", "/auth/idaas/logout", {
      headers: { ...f.headers(s), authorization: "Bearer " + r.body.token },
    });
    expect(f.db.oauth_sessions.deleteMany).toHaveBeenLastCalledWith({
      where: { id: JSON.parse(r.body.token).sid, userId: 7 },
    });
  });
  test("OAuth-only policy blocks password registration, recovery and alternate simple SSO", () => {
    const f = fixture();
    const next = vi.fn();
    process.env.COREGENIE_AUTH_MODE = "idaas";
    for (const path of [
      "/request-token",
      "/request-token/sso/simple",
      "/system/register",
      "/system/recover-account",
      "/system/reset-password",
      "/system/update-password",
      "/invite/token",
    ]) {
      const r = f.response();
      oauthPolicy({ method: "POST", path }, r, next);
      expect(r.statusCode).toBe(403);
    }
    const status = f.response();
    oauthPolicy(
      { method: "GET", path: "/system/public-registration" },
      status,
      next
    );
    expect(status.body.enabled).toBe(false);
    oauthPolicy(
      { method: "POST", path: "/workspace/a/chat" },
      f.response(),
      next
    );
    expect(next).toHaveBeenCalledTimes(1);
    delete process.env.COREGENIE_AUTH_MODE;
    oauthPolicy({ method: "POST", path: "/request-token" }, f.response(), next);
    expect(next).toHaveBeenCalledTimes(2);
  });
  test("redirect allowlist prevents external URLs and authentication loops", () => {
    for (const value of [
      "//evil.test",
      "/\\evil.test",
      "https://evil.test",
      "/login",
      "/api/auth/idaas/start",
      "/oauth/complete",
      "/\nevil.test",
    ])
      expect(safeReturnTo(value)).toBe("/");
    expect(safeReturnTo("/workspace/demo?tab=files")).toBe(
      "/workspace/demo?tab=files"
    );
  });
});
