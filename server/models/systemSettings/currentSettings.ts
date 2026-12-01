import { NativeEmbedder } from "../../utils/EmbeddingEngines/native/index.js";
import { getBaseLLMProviderModel } from "../../utils/helpers/index.js";
import { DEFAULT_AGENT_CLARIFYING_QUESTIONS_ENABLED } from "../../utils/agents/skillDefaults.ts";
export async function currentSettings() {
  const { SystemSettings } = await import("../systemSettings.ts");
  const { hasVectorCachedFiles } = await import("../../utils/files/index.js");

  const llmProvider = process.env.LLM_PROVIDER;
  const vectorDB = process.env.VECTOR_DB;
  const embeddingEngine = process.env.EMBEDDING_ENGINE ?? "native";
  return {
    // --------------------------------------------------------
    // General Settings
    // --------------------------------------------------------
    RequiresAuth: !!process.env.AUTH_TOKEN,
    AuthToken: !!process.env.AUTH_TOKEN,
    JWTSecret: !!process.env.JWT_SECRET,
    StorageDir: process.env.STORAGE_DIR,
    MultiUserMode: await SystemSettings.isMultiUserMode(),
    PublicRegistrationEnabled: await SystemSettings.publicRegistrationEnabled(),
    MemoryEnabled: await SystemSettings.memoriesEnabled(),
    MemoryAutoExtraction: await SystemSettings.memoryAutoExtractionSetting(),

    // --------------------------------------------------------
    // Embedder Provider Selection Settings & Configs
    // --------------------------------------------------------
    EmbeddingEngine: embeddingEngine,
    HasExistingEmbeddings: await SystemSettings.hasEmbeddings(), // check if they have any currently embedded documents active in workspaces.
    HasCachedEmbeddings: hasVectorCachedFiles(), // check if they any currently cached embedded docs.
    EmbeddingBasePath: process.env.EMBEDDING_BASE_PATH,
    EmbeddingModelPref:
      embeddingEngine === "native"
        ? NativeEmbedder._getEmbeddingModel()
        : process.env.EMBEDDING_MODEL_PREF,
    EmbeddingOutputDimensions: process.env.EMBEDDING_OUTPUT_DIMENSIONS || null,
    EmbeddingModelMaxChunkLength: process.env.EMBEDDING_MODEL_MAX_CHUNK_LENGTH,
    GenericOpenAiEmbeddingApiKey:
      !!process.env.GENERIC_OPEN_AI_EMBEDDING_API_KEY,
    GenericOpenAiEmbeddingMaxConcurrentChunks:
      process.env.GENERIC_OPEN_AI_EMBEDDING_MAX_CONCURRENT_CHUNKS || 500,
    GenericOpenAiEmbeddingPassagePrefix:
      process.env.GENERIC_OPEN_AI_EMBEDDING_PASSAGE_PREFIX || "",
    GenericOpenAiEmbeddingQueryPrefix:
      process.env.GENERIC_OPEN_AI_EMBEDDING_QUERY_PREFIX || "",

    // --------------------------------------------------------
    // VectorDB Provider Selection Settings & Configs
    // --------------------------------------------------------
    VectorDB: vectorDB,
    ...SystemSettings.vectorDBPreferenceKeys(),

    // --------------------------------------------------------
    // LLM Provider Selection Settings & Configs
    // --------------------------------------------------------
    LLMProvider: llmProvider,
    LLMModel:
      getBaseLLMProviderModel({ provider: llmProvider ?? null }) || null,
    ...SystemSettings.llmPreferenceKeys(),

    // --------------------------------------------------------
    // Agent Settings & Configs
    // --------------------------------------------------------
    AgentBaiduSearchApiKey: !!process.env.AGENT_BAIDU_SEARCH_API_KEY || null,
    AgentSearXNGApiUrl: process.env.AGENT_SEARXNG_API_URL || null,
    AgentTavilyApiKey: !!process.env.AGENT_TAVILY_API_KEY || null,
    AgentExaApiKey: !!process.env.AGENT_EXA_API_KEY || null,

    // --------------------------------------------------------
    // Compliance Settings
    // --------------------------------------------------------
    // Disable View Chat History for the whole instance.
    DisableViewChatHistory: "DISABLE_VIEW_CHAT_HISTORY" in process.env || false,
    WorkspaceDeletionProtection:
      "WORKSPACE_DELETION_PROTECTION" in process.env || false,

    // --------------------------------------------------------
    // Simple SSO Settings
    // --------------------------------------------------------
    SimpleSSOEnabled: "SIMPLE_SSO_ENABLED" in process.env || false,
    SimpleSSONoLogin: "SIMPLE_SSO_NO_LOGIN" in process.env || false,
    SimpleSSONoLoginRedirect: SystemSettings.simpleSSO.noLoginRedirect(),

    // --------------------------------------------------------
    // Agent Skill Settings
    // --------------------------------------------------------
    AgentSkillMaxToolCalls: 500,
    AgentSkillRerankerEnabled: false,
    AgentSkillRerankerTopN: null,
    AgentClarifyingQuestionsEnabled:
      (await SystemSettings.getValueOrFallback(
        { label: "agent_clarifying_questions_enabled" },
        DEFAULT_AGENT_CLARIFYING_QUESTIONS_ENABLED
      )) === "true",
    AgentClarifyingQuestionsMaxPerTurn: Number(
      (await SystemSettings.getValueOrFallback(
        { label: "agent_clarifying_questions_max_per_turn" },
        "3"
      )) || 3
    ),
    AgentExecutionLimitsDisabled:
      await SystemSettings.agentExecutionLimitsDisabled(),
    AgentContextCompactionEnabled:
      await SystemSettings.agentContextCompactionEnabled(),
    AgentSkillToolRestrictionsEnabled:
      await SystemSettings.agentSkillToolRestrictionsEnabled(),
  };
}
