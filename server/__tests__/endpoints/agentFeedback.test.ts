import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../agent-system/feedbackSync.ts", () => ({
  queueAgentFeedbackSync: vi.fn(),
}));

const { AgentFeedbackReason, AgentResponseFeedback } =
  await import("../../models/agentFeedback.ts");
const { AgentRun } = await import("../../models/agentRun.ts");
const { WorkspaceChats } = await import("../../models/workspaceChats.ts");
const { agentFeedbackEndpoints } =
  await import("../../endpoints/agentFeedback.ts");

function feedbackHandler() {
  const routes = new Map();
  const register =
    (method) =>
    (path, ...handlers) =>
      routes.set(`${method} ${path}`, handlers.at(-1));
  const app = {
    get: register("GET"),
    post: register("POST"),
    patch: register("PATCH"),
    put: register("PUT"),
  };
  agentFeedbackEndpoints(app);
  return routes.get("PUT /workspace/:slug/agent-feedback/:chatId");
}

function response() {
  const result = {
    locals: { workspace: { id: 2 }, multiUserMode: false },
    status: vi.fn(),
    json: vi.fn(),
  };
  result.status.mockReturnValue(result);
  return result;
}

describe("Agent feedback endpoint", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(WorkspaceChats, "get").mockResolvedValue({
      id: 10,
      workspaceId: 2,
      user_id: null,
      thread_id: null,
      response: JSON.stringify({
        text: "分析结果",
        agentRunId: "run-10",
        agentId: 3,
      }),
    });
    vi.spyOn(AgentRun, "get").mockResolvedValue({
      id: "run-10",
      workspace_id: 2,
      agent_id: 3,
    });
    vi.spyOn(WorkspaceChats, "_update").mockResolvedValue(true);
    vi.spyOn(AgentResponseFeedback, "getForChat").mockResolvedValue(null);
  });

  it("requires a reason for neutral and bad ratings", async () => {
    const res = response();
    vi.spyOn(AgentFeedbackReason, "getByCodes").mockResolvedValue([]);
    const upsert = vi
      .spyOn(AgentResponseFeedback, "upsert")
      .mockResolvedValue(null);

    await feedbackHandler()(
      {
        params: { chatId: "10", slug: "research" },
        body: { rating: "neutral", reasonCodes: [], comment: "" },
        header: vi.fn(),
      },
      res
    );

    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({ error: "请选择至少一个原因。" })
    );
    expect(upsert).not.toHaveBeenCalled();
  });

  it("does not validate stale reason selections when saving a good rating", async () => {
    const res = response();
    const getReasons = vi
      .spyOn(AgentFeedbackReason, "getByCodes")
      .mockResolvedValue([]);
    vi.spyOn(AgentResponseFeedback, "upsert").mockResolvedValue({
      record: { id: "feedback-10" },
      feedback: {
        rating: "good",
        reasonCodes: [],
        reasons: [],
        comment: "",
      },
    });

    await feedbackHandler()(
      {
        params: { chatId: "10", slug: "research" },
        body: { rating: "good", reasonCodes: ["other"], comment: "" },
        header: vi.fn(),
      },
      res
    );

    expect(getReasons).toHaveBeenCalledWith([], { includeDisabled: true });
    expect(res.status).toHaveBeenCalledWith(200);
    expect(AgentResponseFeedback.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        chatUpdate: expect.objectContaining({ feedbackScore: true }),
      })
    );
  });
});
