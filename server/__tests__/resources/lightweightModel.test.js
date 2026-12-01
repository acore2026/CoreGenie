jest.mock("@langchain/openai", () => ({
  ChatOpenAICompletions: class {},
  ChatOpenAI: jest.fn().mockImplementation((options) => ({ options })),
}));
jest.mock("../../models/systemSettings.ts", () => ({
  SystemSettings: { getValueOrFallback: jest.fn() },
}));
jest.mock("../../utils/AiProviders/genericOpenAi/index.ts", () => ({
  GenericOpenAiLLM: { parseCustomHeaders: () => ({}) },
}));
const { ChatOpenAI } = require("@langchain/openai");
const { SystemSettings } = require("../../models/systemSettings.ts");
const {
  createChatModel,
  createLightweightChatModel,
} = require("../../resources/models.ts");
beforeEach(() => {
  jest.clearAllMocks();
  SystemSettings.getValueOrFallback.mockImplementation(async ({ label }) =>
    label.endsWith("provider") ? "generic-openai" : "fast-model"
  );
});
it("uses the designated provider and model for explicitly lightweight work", async () => {
  await createLightweightChatModel({
    workspace: { agentProvider: "openai", agentModel: "large-model" },
    maxTokens: 64,
  });
  expect(ChatOpenAI).toHaveBeenCalledWith(
    expect.objectContaining({
      model: "fast-model",
      maxTokens: 64,
      temperature: 0,
      modelKwargs: { thinking: { type: "disabled" } },
    })
  );
});
it("leaves the main model untouched", () => {
  createChatModel({
    workspace: { agentProvider: "openai", agentModel: "large-model" },
  });
  expect(ChatOpenAI).toHaveBeenCalledWith(
    expect.objectContaining({ model: "large-model" })
  );
  expect(SystemSettings.getValueOrFallback).not.toHaveBeenCalled();
});
it.each(["glm-5.3", "glm-5.3-flash", "glm-5.3-flashx"])(
  "uses supported lightweight reasoning parameters for %s",
  (model) => {
    createChatModel({
      workspace: { agentProvider: "generic-openai" },
      model,
      thinking: false,
    });
    expect(ChatOpenAI).toHaveBeenCalledWith(
      expect.objectContaining({
        model,
        modelKwargs: { thinking: { type: "enabled" }, reasoning_effort: "low" },
      })
    );
  }
);
it("inherits the conversation model when configuration is empty", async () => {
  SystemSettings.getValueOrFallback.mockResolvedValue("");
  await createLightweightChatModel({
    workspace: { agentProvider: "openai", agentModel: "current-model" },
  });
  expect(ChatOpenAI).toHaveBeenCalledWith(
    expect.objectContaining({ model: "current-model" })
  );
});
it("does not combine an incomplete selection with the wrong provider", async () => {
  SystemSettings.getValueOrFallback.mockImplementation(async ({ label }) =>
    label.endsWith("provider") ? "generic-openai" : ""
  );
  await createLightweightChatModel({
    workspace: { agentProvider: "openai", agentModel: "current-model" },
  });
  expect(ChatOpenAI).toHaveBeenCalledWith(
    expect.objectContaining({ model: "current-model" })
  );
});
