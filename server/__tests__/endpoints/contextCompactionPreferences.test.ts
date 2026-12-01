import { afterEach, expect, it, vi } from "vitest";

vi.mock("../../utils/http/index.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../utils/http/index.ts")>()),
  userFromSession: vi.fn(),
  reqBody: (request) => request.body,
}));
const { userFromSession } = await import("../../utils/http/index.ts");
const { SystemSettings } = await import("../../models/systemSettings.ts");
const { adminEndpoints } = await import("../../endpoints/admin/index.ts");
const key = "agent_context_compaction_enabled";
const routes = new Map();
const register =
  (method) =>
  (path, ...handlers) =>
    routes.set(method + " " + path, handlers.at(-1));
adminEndpoints({
  get: register("GET"),
  post: register("POST"),
  delete: register("DELETE"),
  put: register("PUT"),
});
function response() {
  const res = {
    status: vi.fn(),
    json: vi.fn(),
    sendStatus: vi.fn(),
    end: vi.fn(),
  };
  res.status.mockReturnValue(res);
  res.sendStatus.mockReturnValue(res);
  return res;
}
afterEach(() => vi.restoreAllMocks());

it("defaults the absent setting to true", async () => {
  const get = vi
    .spyOn(SystemSettings, "getValueOrFallback")
    .mockResolvedValue("true");
  expect(await SystemSettings.agentContextCompactionEnabled()).toBe(true);
  expect(get).toHaveBeenCalledWith({ label: key }, "true");
});
it.each([
  ["true", true],
  ["false", false],
  ["1", false],
  [null, false],
])(
  "only the explicit true value enables compaction (%s)",
  async (value, enabled) => {
    vi.spyOn(SystemSettings, "getValueOrFallback").mockResolvedValue(value);
    expect(await SystemSettings.agentContextCompactionEnabled()).toBe(enabled);
  }
);
it("registers and normalizes the setting", () => {
  expect(SystemSettings.supportedFields).toContain(key);
  expect(SystemSettings.publicFields).toContain(key);
  expect(SystemSettings.validations[key](true)).toBe("true");
  expect(SystemSettings.validations[key]("false")).toBe("false");
  expect(SystemSettings.validations[key]("yes")).toBe("false");
});
it("returns true to an administrator before any setting is saved", async () => {
  userFromSession.mockResolvedValue({ role: "admin" });
  vi.spyOn(SystemSettings, "get").mockResolvedValue(null);
  const res = response();
  await routes.get("GET /admin/system-preferences-for")(
    { query: { labels: key } },
    res
  );
  expect(res.json).toHaveBeenCalledWith({ settings: { [key]: "true" } });
});
it("allows an administrator to save the switch", async () => {
  userFromSession.mockResolvedValue({ role: "admin" });
  const update = vi
    .spyOn(SystemSettings, "updateSettings")
    .mockResolvedValue({ success: true, error: null });
  await routes.get("POST /admin/system-preferences")(
    { body: { [key]: "true" } },
    response()
  );
  expect(update).toHaveBeenCalledWith({ [key]: "true" });
});
it("does not allow a manager to change global compaction", async () => {
  userFromSession.mockResolvedValue({ role: "manager" });
  const update = vi
    .spyOn(SystemSettings, "updateSettings")
    .mockResolvedValue({ success: true, error: null });
  await routes.get("POST /admin/system-preferences")(
    { body: { [key]: "true" } },
    response()
  );
  expect(update).toHaveBeenCalledWith({});
});
