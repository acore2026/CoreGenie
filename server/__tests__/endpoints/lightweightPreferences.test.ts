import { afterEach, expect, it, vi } from "vitest";

vi.mock("../../utils/http/index.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../utils/http/index.ts")>()),
  userFromSession: vi.fn(),
  reqBody: (request) => request.body,
}));
const { userFromSession } = await import("../../utils/http/index.ts");
const { SystemSettings } = await import("../../models/systemSettings.ts");
const { adminEndpoints } = await import("../../endpoints/admin/index.ts");
const routes = new Map();
const register =
  (method) =>
  (path, ...handlers) =>
    routes.set(`${method} ${path}`, handlers.at(-1));
adminEndpoints({
  get: register("GET"),
  post: register("POST"),
  delete: register("DELETE"),
  put: register("PUT"),
});
const response = () => {
  const res = {
    status: vi.fn(),
    json: vi.fn(),
    sendStatus: vi.fn(),
    end: vi.fn(),
  };
  res.status.mockReturnValue(res);
  res.sendStatus.mockReturnValue(res);
  return res;
};
afterEach(() => vi.restoreAllMocks());
it("returns the lightweight settings to admins", async () => {
  userFromSession.mockResolvedValue({ role: "admin" });
  vi.spyOn(SystemSettings, "get").mockImplementation(async ({ label }) => ({
    value: label.endsWith("provider") ? "generic-openai" : "fast-model",
  }));
  const res = response();
  await routes.get("GET /admin/system-preferences-for")(
    { query: { labels: "lightweight_model_provider,lightweight_model_name" } },
    res
  );
  expect(res.json).toHaveBeenCalledWith({
    settings: {
      lightweight_model_provider: "generic-openai",
      lightweight_model_name: "fast-model",
    },
  });
});
it("does not expose model configuration to managers", async () => {
  userFromSession.mockResolvedValue({ role: "manager" });
  const res = response();
  await routes.get("GET /admin/system-preferences-for")(
    { query: { labels: "lightweight_model_provider,lightweight_model_name" } },
    res
  );
  expect(res.json).toHaveBeenCalledWith({ settings: {} });
});
it("reports save failures instead of claiming success", async () => {
  userFromSession.mockResolvedValue({ role: "admin" });
  vi.spyOn(SystemSettings, "updateSettings").mockResolvedValue({
    success: false,
    error: "invalid model",
  });
  const res = response();
  await routes.get("POST /admin/system-preferences")(
    { body: { lightweight_model_name: "bad" } },
    res
  );
  expect(res.status).toHaveBeenCalledWith(400);
  expect(res.json).toHaveBeenCalledWith({
    success: false,
    error: "invalid model",
  });
});
it("strips model changes from manager requests", async () => {
  userFromSession.mockResolvedValue({ role: "manager" });
  const update = vi
    .spyOn(SystemSettings, "updateSettings")
    .mockResolvedValue({ success: true, error: null });
  await routes.get("POST /admin/system-preferences")(
    {
      body: {
        lightweight_model_name: "fast",
        lightweight_model_provider: "openai",
      },
    },
    response()
  );
  expect(update).toHaveBeenCalledWith({});
});
it("validates and allows clearing the model selection", () => {
  expect(SystemSettings.validations.lightweight_model_provider("")).toBe("");
  expect(SystemSettings.validations.lightweight_model_name(" fast ")).toBe(
    "fast"
  );
  expect(() =>
    SystemSettings.validations.lightweight_model_provider("unsupported")
  ).toThrow();
  expect(() =>
    SystemSettings.validations.lightweight_model_name("bad\nname")
  ).toThrow();
  expect(() =>
    SystemSettings.validations.lightweight_model_name("x".repeat(201))
  ).toThrow();
});
