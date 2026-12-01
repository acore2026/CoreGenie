import { errorMessage } from "../../utils/errors/message.ts";
import { isValidUrl, safeJsonParse } from "../../utils/http/index.ts";
import { MetaGenerator } from "../../utils/boot/MetaGenerator.ts";
import { purgeEntireVectorCache } from "../../utils/files/index.ts";
import { mergeConnections } from "./sqlConnections.ts";
export const validations: Record<string, (value: unknown) => unknown> = {
  agent_context_compaction_enabled: (update) =>
    String(update) === "true" ? "true" : "false",
  agent_execution_limits_disabled: (update) =>
    String(update) === "true" ? "true" : "false",
  agent_skill_tool_restrictions_enabled: (update) =>
    String(update) === "true" ? "true" : "false",
  footer_data: (updates) => {
    try {
      const array = JSON.parse(String(updates))
        .filter((setting: { url?: string }) => isValidUrl(setting.url))
        .slice(0, 3); // max of 3 items in footer.
      return JSON.stringify(array);
    } catch {
      console.error(`Failed to run validation function on footer_data`);
      return JSON.stringify([]);
    }
  },
  text_splitter_chunk_size: (update) => {
    try {
      if (update === null || Number.isNaN(Number(update)))
        throw new Error("Value is not a number.");
      if (Number(update) <= 0) throw new Error("Value must be non-zero.");
      purgeEntireVectorCache();
      return Number(update);
    } catch (e) {
      console.error(
        `Failed to run validation function on text_splitter_chunk_size`,
        errorMessage(e)
      );
      return 1000;
    }
  },
  text_splitter_chunk_overlap: (update) => {
    try {
      if (update === null || Number.isNaN(Number(update)))
        throw new Error("Value is not a number");
      if (Number(update) < 0) throw new Error("Value cannot be less than 0.");
      purgeEntireVectorCache();
      return Number(update);
    } catch (e) {
      console.error(
        `Failed to run validation function on text_splitter_chunk_overlap`,
        errorMessage(e)
      );
      return 20;
    }
  },
  agent_search_provider: (update) => {
    try {
      if (update === "none") return null;
      if (
        ![
          "tavily-search",
          "exa-search",
          "baidu-search",
          "searxng-engine",
          "duckduckgo-engine",
        ].includes(String(update))
      )
        throw new Error("Invalid SERP provider.");
      return String(update);
    } catch (e) {
      console.error(
        `Failed to run validation function on agent_search_provider`,
        errorMessage(e)
      );
      return null;
    }
  },
  default_agent_skills: (updates) => {
    try {
      if (typeof updates !== "string")
        throw new TypeError("Expected comma-separated skill names.");
      const skills = updates.split(",").filter((skill) => !!skill);
      return JSON.stringify(skills);
    } catch {
      console.error(`Could not validate agent skills.`);
      return JSON.stringify([]);
    }
  },
  memory_enabled: async (update) => {
    try {
      const enabled = String(update) === "true";
      const { BackgroundService } =
        await import("../../utils/BackgroundWorkers/index.js");
      const bgService = new BackgroundService();
      const { SystemSettings } = await import("../systemSettings.ts");
      const autoSetting = await SystemSettings.get({
        label: "memory_auto_extraction",
      });
      const autoOn = !autoSetting || autoSetting.value === "true";
      await bgService.syncMemoryJob(enabled && autoOn);
      return String(enabled);
    } catch (e) {
      console.error(
        `Failed to run validation function on memory_enabled`,
        errorMessage(e)
      );
      return String(update);
    }
  },
  memory_auto_extraction: async (update) => {
    try {
      const enabled = String(update) === "true";
      const { BackgroundService } =
        await import("../../utils/BackgroundWorkers/index.js");
      const bgService = new BackgroundService();
      const { SystemSettings } = await import("../systemSettings.ts");
      const memoriesOn = await SystemSettings.memoriesEnabled();
      await bgService.syncMemoryJob(memoriesOn && enabled);
      return String(enabled);
    } catch (e) {
      console.error(
        `Failed to run validation function on memory_auto_extraction`,
        errorMessage(e)
      );
      return String(update);
    }
  },
  disabled_agent_skills: (updates) => {
    try {
      if (typeof updates !== "string")
        throw new TypeError("Expected comma-separated skill names.");
      const skills = updates.split(",").filter((skill) => !!skill);
      return JSON.stringify(skills);
    } catch {
      console.error(`Could not validate disabled agent skills.`);
      return JSON.stringify([]);
    }
  },
  disabled_filesystem_skills: (updates) => {
    try {
      if (typeof updates !== "string")
        throw new TypeError("Expected comma-separated skill names.");
      const skills = updates.split(",").filter((skill) => !!skill);
      return JSON.stringify(skills);
    } catch {
      console.error(`Could not validate disabled filesystem skills.`);
      return JSON.stringify([]);
    }
  },
  disabled_create_files_skills: (updates) => {
    try {
      if (typeof updates !== "string")
        throw new TypeError("Expected comma-separated skill names.");
      const skills = updates.split(",").filter((skill) => !!skill);
      return JSON.stringify(skills);
    } catch {
      console.error(`Could not validate disabled create files skills.`);
      return JSON.stringify([]);
    }
  },
  agent_sql_connections: async (updates) => {
    const { SystemSettings } = await import("../systemSettings.ts");
    const existingConnections = safeJsonParse(
      (await SystemSettings.get({ label: "agent_sql_connections" }))?.value ??
        null,
      []
    );
    try {
      const updatedConnections = mergeConnections(
        existingConnections,
        safeJsonParse(typeof updates === "string" ? updates : null, [])
      );
      return JSON.stringify(updatedConnections);
    } catch {
      console.error(`Failed to merge connections`);
      return JSON.stringify(existingConnections ?? []);
    }
  },
  agent_clarifying_questions_enabled: (update) => {
    if (typeof update === "boolean") return update ? "true" : "false";
    return String(update) === "true" ? "true" : "false";
  },
  public_registration_enabled: (update) => {
    if (typeof update === "boolean") return update ? "true" : "false";
    return String(update) === "true" ? "true" : "false";
  },
  agent_clarifying_questions_max_per_turn: (update) => {
    const n = Number(update);
    if (!Number.isFinite(n) || n < 1) return 3;
    return Math.min(Math.floor(n), 10);
  },
  experimental_live_file_sync: (update) => {
    if (typeof update === "boolean")
      return update === true ? "enabled" : "disabled";
    if (!["enabled", "disabled"].includes(String(update))) return "disabled";
    return String(update);
  },
  meta_page_title: (newTitle) => {
    try {
      if (typeof newTitle !== "string" || !newTitle) return null;
      return String(newTitle);
    } catch {
      return null;
    } finally {
      new MetaGenerator().clearConfig();
    }
  },
  meta_page_favicon: (faviconUrl) => {
    if (!faviconUrl) return null;
    try {
      const url = new URL(String(faviconUrl));
      return url.toString();
    } catch {
      return null;
    } finally {
      new MetaGenerator().clearConfig();
    }
  },
  hub_api_key: (apiKey) => {
    if (!apiKey) return null;
    return String(apiKey);
  },
  default_predefined_agent_id: (id) => {
    const value = Number(id);
    return Number.isInteger(value) && value > 0 ? String(value) : null;
  },
  lightweight_model_provider: (provider) => {
    if (!["", "openai", "generic-openai"].includes(String(provider)))
      throw new Error("请选择支持的轻量任务模型服务商。");
    return provider;
  },
  lightweight_model_name: (model) => {
    if (
      typeof model !== "string" ||
      model.trim().length > 200 ||
      /[\r\n]/.test(model)
    )
      throw new Error("模型名称不能超过 200 个字符，且不能包含换行。");
    return model.trim();
  },
  global_system_prompt: (prompt) =>
    String(prompt ?? "")
      .trim()
      .slice(0, 40_000),
};
