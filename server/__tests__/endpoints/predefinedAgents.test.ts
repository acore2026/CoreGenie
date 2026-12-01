import { afterEach, describe, expect, it, vi } from "vitest";
import * as displayOrderModule from "../../models/displayOrder.ts";
import * as prismaModule from "../../utils/prisma/index.ts";
import * as systemSettingsModule from "../../models/systemSettings.ts";
vi.mock("../../utils/MCP/index.ts", () => ({
  MCPCompatibilityLayer: vi.fn().mockImplementation(function () {
    return {
      activeMCPServers: vi.fn().mockResolvedValue([]),
    };
  }),
}));

const {
  activeToolOptions,
  cleanExamplePrompts,
  predefinedAgentEndpoints,
  validateAgentPayload,
} = await import("../../endpoints/predefinedAgents/index.ts");
const { PredefinedAgent } = await import("../../models/predefinedAgent.ts");

afterEach(() => vi.restoreAllMocks());

describe("roster display order permissions", () => {
  function route() {
    const routes = new Map();
    predefinedAgentEndpoints({
      get: vi.fn(),
      put: vi.fn(),
      delete: vi.fn(),
      post: (path, middleware, handler) =>
        routes.set(path, { middleware, handler }),
    });
    return routes.get("/admin/display-order/:kind");
  }

  it("requires the administrator role in multi-user mode", async () => {
    const next = vi.fn();
    const response = {
      locals: { multiUserMode: true, user: { role: "default" } },
      sendStatus: vi.fn().mockReturnValue({ end: vi.fn() }),
    };
    await route().middleware[1]({}, response, next);
    expect(response.sendStatus).toHaveBeenCalledWith(401);
    expect(next).not.toHaveBeenCalled();
    response.locals.user.role = "admin";
    await route().middleware[1]({}, response, next);
    expect(next).toHaveBeenCalledTimes(1);
  });

  it("saves only supported list kinds and reports validation errors", async () => {
    const { DisplayOrder } = displayOrderModule;
    const save = vi.spyOn(DisplayOrder, "save").mockResolvedValue();
    const response = { json: vi.fn(), sendStatus: vi.fn(), status: vi.fn() };
    response.status.mockReturnValue(response);
    const { handler } = route();
    await handler(
      { params: { kind: "agents" }, body: { ids: [2, 1] } },
      response
    );
    expect(save).toHaveBeenCalledWith("agents", [2, 1]);
    await handler({ params: { kind: "unknown" }, body: {} }, response);
    expect(response.sendStatus).toHaveBeenCalledWith(404);
    save.mockRejectedValue(new Error("invalid order"));
    await handler(
      { params: { kind: "quick-tasks" }, body: { ids: [9] } },
      response
    );
    expect(response.status).toHaveBeenCalledWith(400);
    expect(response.json).toHaveBeenCalledWith({
      success: false,
      error: "invalid order",
    });
  });
});

describe("predefined Agent example prompts", () => {
  it("keeps a short label and a detailed prompt as separate values", () => {
    expect(
      cleanExamplePrompts([
        {
          label: "比较两家公司在指定 KI 上的路线",
          prompt: "聚焦 KI #18，按会议比较 Huawei 与 Ericsson 的提案。",
        },
      ])
    ).toEqual([
      {
        label: "比较两家公司在指定 KI 上的路线",
        prompt: "聚焦 KI #18，按会议比较 Huawei 与 Ericsson 的提案。",
      },
    ]);
  });

  it("continues to accept existing string prompts", () => {
    expect(cleanExamplePrompts(["分析指定提案"])).toEqual(["分析指定提案"]);
  });
});

describe("predefined Agent availability", () => {
  it("keeps runtime availability separate from roster visibility", () => {
    expect(
      validateAgentPayload({
        name: "内部研究助手",
        systemPrompt: "完成委派的研究任务。",
        enabled: true,
        showInRoster: false,
      })
    ).toEqual({
      data: expect.objectContaining({
        enabled: true,
        showInRoster: false,
      }),
    });
  });

  it("offers Agent delegation as an explicit tool permission", async () => {
    await expect(activeToolOptions()).resolves.toContainEqual({
      id: "agent.call",
      name: "调用其他 Agent",
    });
  });

  it("allows the built-in global default Agent to be disabled", async () => {
    const routes = new Map();
    const app = {
      get: vi.fn(),
      post: vi.fn(),
      delete: vi.fn(),
      put: vi.fn((path, _middleware, handler) => routes.set(path, handler)),
    };
    predefinedAgentEndpoints(app);
    vi.spyOn(PredefinedAgent, "get").mockResolvedValue({
      id: 2,
      name: "通用助手",
      isBuiltinDefault: true,
      enabled: true,
    });
    vi.spyOn(PredefinedAgent, "update").mockResolvedValue({
      id: 2,
      name: "通用助手",
      isBuiltinDefault: true,
      enabled: false,
    });
    const json = vi.fn();
    const response = {
      status: vi.fn(() => ({ json })),
    };

    await routes.get("/admin/predefined-agents/:id")(
      {
        params: { id: "2" },
        body: {
          name: "通用助手",
          systemPrompt: "You are a helpful assistant.",
          enabled: false,
        },
      },
      response
    );

    expect(PredefinedAgent.update).toHaveBeenCalledWith(
      2,
      expect.objectContaining({ enabled: false })
    );
    expect(response.status).toHaveBeenCalledWith(200);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({
        success: true,
        agent: expect.objectContaining({ enabled: false }),
      })
    );
  });

  it("falls back to the enabled built-in default agent when no valid default setting exists", async () => {
    const prisma = prismaModule.default;
    const { SystemSettings } = systemSettingsModule;
    vi.spyOn(SystemSettings, "getValueOrFallback").mockResolvedValue("99");
    vi.spyOn(PredefinedAgent, "get").mockResolvedValue(null);
    vi.spyOn(prisma.predefined_agents, "findFirst").mockResolvedValue({
      id: 7,
    });

    await expect(PredefinedAgent.defaultId()).resolves.toBe(7);
    expect(prisma.predefined_agents.findFirst).toHaveBeenCalledWith({
      where: { isBuiltinDefault: true, enabled: true, showInRoster: true },
      select: { id: true },
    });
  });
});

describe("predefined Agent runtime selection", () => {
  it("keeps a selected registered runtime and normalizes its configuration", () => {
    expect(
      validateAgentPayload({
        name: "研究助手",
        systemPrompt: "根据资料完成研究。",
        runtimeKey: "evidence-research",
        runtimeConfig: {
          plannerModel: "planner-v1",
          unknown: "discarded",
        },
      })
    ).toEqual({
      data: expect.objectContaining({
        runtimeKey: "evidence-research",
        runtimeConfig: expect.objectContaining({
          attachmentMode: "parsed",
          plannerModel: "planner-v1",
          requiredCompletionTools: [],
        }),
      }),
    });
  });

  it("rejects an unregistered runtime", () => {
    expect(
      validateAgentPayload({
        name: "测试助手",
        systemPrompt: "完成测试。",
        runtimeKey: "unknown-runtime",
      })
    ).toEqual({ error: 'Unknown Agent runtime "unknown-runtime".' });
  });
});
