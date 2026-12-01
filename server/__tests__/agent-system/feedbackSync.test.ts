import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mockAgentFeedbackReason = { list: vi.fn() };
const mockAgentResponseFeedback = {
  markSynced: vi.fn(),
  markSyncError: vi.fn(),
};

vi.mock("../../models/agentFeedback.ts", () => ({
  AgentFeedbackReason: mockAgentFeedbackReason,
  AgentResponseFeedback: mockAgentResponseFeedback,
}));
vi.mock("../../agent-system/observability.ts", () => ({
  agentTraceId: vi.fn(async (runId) => `trace-${runId}`),
  langfuseConfiguration: vi.fn(() => ({ enabled: false })),
}));

const {
  RATING_SCORE_NAME,
  resetFeedbackSyncForTests,
  scoreId,
  scoreNameForReason,
  syncFeedbackRecord,
} = await import("../../agent-system/feedbackSync.ts");

function mockLangfuse(reasons) {
  const configs = [
    { id: "rating-config", name: RATING_SCORE_NAME, isArchived: false },
    ...reasons.map((reason) => ({
      id: `${reason.code}-config`,
      name: scoreNameForReason(reason.code),
      isArchived: false,
    })),
  ];
  return {
    api: {
      observations: {
        getMany: vi.fn(async () => ({ data: [{ id: "observation-1" }] })),
      },
      scoreConfigs: {
        get: vi.fn(async () => ({ data: configs })),
        create: vi.fn(),
      },
      legacy: { scoreV1: { delete: vi.fn(async () => undefined) } },
    },
    score: {
      create: vi.fn(),
      flush: vi.fn(async () => undefined),
    },
  };
}

describe("Langfuse Agent feedback sync", () => {
  const reasons = [
    { code: "incorrect", label: "内容不准确" },
    { code: "other", label: "其他" },
  ];
  const record = {
    id: "feedback-1",
    run_id: "run-1",
    chat_id: 10,
    workspace_id: 2,
    agent_id: 3,
    source: "user",
    rating: "bad",
    reasons: JSON.stringify([reasons[0]]),
    comment: "版本有误",
    deletedAt: null,
  };

  beforeEach(() => {
    vi.clearAllMocks();
    resetFeedbackSyncForTests();
    mockAgentFeedbackReason.list.mockResolvedValue(reasons);
  });

  afterEach(() => vi.restoreAllMocks());

  it("writes one categorical rating and boolean scores only for selected reasons", async () => {
    const langfuse = mockLangfuse(reasons);
    await expect(syncFeedbackRecord(record, { langfuse })).resolves.toBe(true);
    expect(langfuse.score.create).toHaveBeenCalledTimes(2);
    expect(langfuse.score.create).toHaveBeenCalledWith(
      expect.objectContaining({
        id: scoreId(record.id, RATING_SCORE_NAME),
        traceId: "trace-run-1",
        name: RATING_SCORE_NAME,
        value: "bad",
        dataType: "CATEGORICAL",
        comment: "原因：内容不准确\n版本有误",
      })
    );
    expect(langfuse.score.create).toHaveBeenCalledWith(
      expect.objectContaining({
        name: "user-reason-incorrect",
        value: 1,
        dataType: "BOOLEAN",
      })
    );
    expect(langfuse.api.legacy.scoreV1.delete).toHaveBeenCalledWith(
      scoreId(record.id, "user-reason-other")
    );
    expect(mockAgentResponseFeedback.markSynced).toHaveBeenCalledWith(
      record.id
    );
  });

  it("deletes deterministic remote scores when feedback is withdrawn", async () => {
    const langfuse = mockLangfuse(reasons);
    await expect(
      syncFeedbackRecord({ ...record, deletedAt: new Date() }, { langfuse })
    ).resolves.toBe(true);
    expect(langfuse.api.legacy.scoreV1.delete).toHaveBeenCalledTimes(3);
    expect(langfuse.score.create).not.toHaveBeenCalled();
  });

  it("still syncs scores when the API key cannot manage score configs", async () => {
    const langfuse = mockLangfuse(reasons);
    langfuse.api.scoreConfigs.get.mockRejectedValue(new Error("forbidden"));
    vi.spyOn(console, "warn").mockImplementation(() => {});
    await expect(syncFeedbackRecord(record, { langfuse })).resolves.toBe(true);
    expect(langfuse.score.create).toHaveBeenCalledTimes(2);
    expect(langfuse.score.create).toHaveBeenCalledWith(
      expect.objectContaining({
        name: RATING_SCORE_NAME,
        configId: undefined,
      })
    );
    expect(mockAgentResponseFeedback.markSynced).toHaveBeenCalledWith(
      record.id
    );
  });

  it("keeps local feedback pending for retry when Langfuse rejects a flush", async () => {
    const langfuse = mockLangfuse(reasons);
    vi.spyOn(console, "error").mockImplementation(() => {});
    langfuse.score.flush.mockRejectedValue(new Error("network unavailable"));
    await expect(syncFeedbackRecord(record, { langfuse })).resolves.toBe(false);
    expect(mockAgentResponseFeedback.markSyncError).toHaveBeenCalledWith(
      record.id,
      "network unavailable"
    );
  });

  it("removes orphan scores instead of linking feedback to a missing old trace", async () => {
    const langfuse = mockLangfuse(reasons);
    langfuse.api.observations.getMany.mockResolvedValue({ data: [] });
    vi.spyOn(console, "warn").mockImplementation(() => {});

    await expect(syncFeedbackRecord(record, { langfuse })).resolves.toBe(true);

    expect(langfuse.api.legacy.scoreV1.delete).toHaveBeenCalledTimes(3);
    expect(langfuse.score.create).not.toHaveBeenCalled();
    expect(mockAgentResponseFeedback.markSynced).toHaveBeenCalledWith(
      record.id
    );
  });

  it("retries briefly while a new trace may still be ingesting", async () => {
    const langfuse = mockLangfuse(reasons);
    langfuse.api.observations.getMany.mockResolvedValue({ data: [] });

    await expect(
      syncFeedbackRecord(
        { ...record, createdAt: new Date(Date.now() - 1_000) },
        { langfuse }
      )
    ).resolves.toBe(false);

    expect(mockAgentResponseFeedback.markSyncError).toHaveBeenCalledWith(
      record.id,
      "Langfuse trace is not available yet."
    );
    expect(langfuse.api.legacy.scoreV1.delete).not.toHaveBeenCalled();
    expect(langfuse.score.create).not.toHaveBeenCalled();
  });
});
