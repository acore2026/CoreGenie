import "./systemSettings/environment.ts";
import type { Prisma } from "@prisma/client";
import prisma from "../utils/prisma/index.js";
import { errorMessage } from "../utils/errors/message.ts";
import { PGVector } from "../utils/vectorDbProviders/pgvector/index.js";
import { synchronizeWrites } from "../config-sync/index.js";
import { currentSettings } from "./systemSettings/currentSettings.ts";
import { settingsFields } from "./systemSettings/fields.ts";
import { validations } from "./systemSettings/validations.ts";
import { parseConnections } from "./systemSettings/sqlConnections.ts";

export const SystemSettings = {
  ...settingsFields,
  validations,
  currentSettings,
  get: async function (clause: Prisma.system_settingsWhereInput = {}) {
    try {
      const setting = await prisma.system_settings.findFirst({ where: clause });
      return setting || null;
    } catch (error) {
      console.error(errorMessage(error));
      return null;
    }
  },

  getValueOrFallback: async function <T = null>(
    clause: Prisma.system_settingsWhereInput = {},
    fallback?: T
  ) {
    try {
      return (await this.get(clause))?.value ?? fallback ?? null;
    } catch (error) {
      console.error(errorMessage(error));
      return fallback ?? null;
    }
  },

  where: async function (
    clause: Prisma.system_settingsWhereInput = {},
    limit?: number
  ) {
    try {
      const settings = await prisma.system_settings.findMany({
        where: clause,
        take: limit || undefined,
      });
      return settings;
    } catch (error) {
      console.error(errorMessage(error));
      return [];
    }
  },

  // Can take generic keys and will pre-filter invalid keys
  // from the set before sending to the explicit update function
  // that will then enforce validations as well.
  updateSettings: async function (updates: Record<string, unknown> = {}) {
    const validFields = Object.keys(updates).filter((key) =>
      this.supportedFields.includes(key)
    );

    Object.entries(updates).forEach(([key]) => {
      if (validFields.includes(key)) return;
      delete updates[key];
    });

    return this._updateSettings(updates);
  },

  delete: async function (clause: Prisma.system_settingsWhereInput = {}) {
    try {
      if (!Object.keys(clause).length)
        throw new Error("Clause cannot be empty");
      await prisma.system_settings.deleteMany({ where: clause });
      return true;
    } catch (error) {
      console.error(errorMessage(error));
      return false;
    }
  },

  // Explicit update of settings + key validations.
  // Only use this method when directly setting a key value
  // that takes no user input for the keys being modified.
  _updateSettings: async function (updates: Record<string, unknown> = {}) {
    try {
      const updatePromises = [];
      for (const key of Object.keys(updates)) {
        let validatedValue = updates[key];
        if (Object.hasOwn(this.validations, key))
          validatedValue = await this.validations[key](updates[key]);

        if (validatedValue === undefined) continue;

        updatePromises.push(
          prisma.system_settings.upsert({
            where: { label: key },
            update: {
              value: validatedValue === null ? null : String(validatedValue),
            },
            create: {
              label: key,
              value: validatedValue === null ? null : String(validatedValue),
            },
          })
        );
      }

      await Promise.all(updatePromises);
      return { success: true, error: null };
    } catch (error) {
      console.error("FAILED TO UPDATE SYSTEM SETTINGS", errorMessage(error));
      return { success: false, error: errorMessage(error) };
    }
  },

  isMultiUserMode: async function () {
    try {
      const setting = await this.get({ label: "multi_user_mode" });
      return setting?.value === "true";
    } catch (error) {
      console.error(errorMessage(error));
      return false;
    }
  },

  publicRegistrationEnabled: async function () {
    try {
      if (!(await this.isMultiUserMode())) return false;
      const setting = await this.get({ label: "public_registration_enabled" });
      return setting?.value === "true";
    } catch (error) {
      console.error(errorMessage(error));
      return false;
    }
  },

  agentExecutionLimitsDisabled: async function () {
    try {
      return (
        (await this.getValueOrFallback(
          { label: "agent_execution_limits_disabled" },
          "false"
        )) === "true"
      );
    } catch (error) {
      console.error(errorMessage(error));
      return false;
    }
  },

  agentContextCompactionEnabled: async function () {
    return (
      (await this.getValueOrFallback(
        { label: "agent_context_compaction_enabled" },
        "true"
      )) === "true"
    );
  },

  agentSkillToolRestrictionsEnabled: async function () {
    try {
      return (
        (await this.getValueOrFallback(
          { label: "agent_skill_tool_restrictions_enabled" },
          "false"
        )) === "true"
      );
    } catch (error) {
      console.error(errorMessage(error));
      return false;
    }
  },

  memoriesEnabled: async function () {
    try {
      const setting = await this.get({ label: "memory_enabled" });
      return !setting || setting.value === "true";
    } catch (error) {
      console.error(errorMessage(error));
      return false;
    }
  },

  autoMemoriesEnabled: async function () {
    try {
      if (!(await this.memoriesEnabled())) return false;
      const setting = await this.get({ label: "memory_auto_extraction" });
      return !setting || setting.value === "true";
    } catch (error) {
      console.error(errorMessage(error));
      return false;
    }
  },

  memoryAutoExtractionSetting: async function () {
    try {
      const setting = await this.get({ label: "memory_auto_extraction" });
      return !setting || setting.value === "true";
    } catch (error) {
      console.error(errorMessage(error));
      return true;
    }
  },

  isOnboardingComplete: async function () {
    try {
      const setting = await this.get({ label: "onboarding_complete" });
      return setting?.value === "true";
    } catch (error) {
      console.error(errorMessage(error));
      return false;
    }
  },

  markOnboardingComplete: async function () {
    try {
      const { success } = await this._updateSettings({
        onboarding_complete: true,
      });
      return success;
    } catch (error) {
      console.error(errorMessage(error));
      return false;
    }
  },

  currentLogoFilename: async function () {
    try {
      const setting = await this.get({ label: "logo_filename" });
      return setting?.value || null;
    } catch (error) {
      console.error(errorMessage(error));
      return null;
    }
  },

  hasEmbeddings: async function () {
    try {
      const { Document } = await import("./documents.ts");
      const count = await Document.count({}, 1);
      return count > 0;
    } catch (error) {
      console.error(errorMessage(error));
      return false;
    }
  },

  vectorDBPreferenceKeys: function () {
    return {
      // PGVector Keys
      PGVectorConnectionString: !!PGVector.connectionString() || false,
      PGVectorTableName: PGVector.tableName(),
    };
  },

  llmPreferenceKeys: function () {
    return {
      // OpenAI Keys
      OpenAiKey: !!process.env.OPEN_AI_KEY,
      OpenAiModelPref: process.env.OPEN_MODEL_PREF || "gpt-4.1-nano",

      // Generic OpenAI Keys
      GenericOpenAiBasePath: process.env.GENERIC_OPEN_AI_BASE_PATH,
      GenericOpenAiModelPref: process.env.GENERIC_OPEN_AI_MODEL_PREF,
      GenericOpenAiTokenLimit: process.env.GENERIC_OPEN_AI_MODEL_TOKEN_LIMIT,
      GenericOpenAiKey: !!process.env.GENERIC_OPEN_AI_API_KEY,
      GenericOpenAiMaxTokens: process.env.GENERIC_OPEN_AI_MAX_TOKENS,
    };
  },

  agent_sql_connections: async function () {
    const setting = await SystemSettings.get({
      label: "agent_sql_connections",
    });
    if (!setting) return [];

    return parseConnections(setting.value);
  },
  getFeatureFlags: async function () {
    return {
      experimental_live_file_sync:
        (await SystemSettings.get({ label: "experimental_live_file_sync" }))
          ?.value === "enabled",
    };
  },

  /**
   * Get user configured Community Hub Settings
   * Connection key is used to authenticate with the Community Hub API
   * for your account.
   * @returns {Promise<{connectionKey: string}>}
   */
  hubSettings: async function () {
    try {
      const hubKey = await this.get({ label: "hub_api_key" });
      return { connectionKey: hubKey?.value || null };
    } catch (error) {
      console.error(errorMessage(error));
      return { connectionKey: null };
    }
  },

  simpleSSO: {
    /**
     * Gets the no login redirect URL. If the conditions below are not met, this will return null.
     * - If simple SSO is not enabled.
     * - If simple SSO login page is not disabled.
     * - If the no login redirect is not a valid URL or is not set.
     * @returns {string | null}
     */
    noLoginRedirect: () => {
      if (!("SIMPLE_SSO_ENABLED" in process.env)) return null; // if simple SSO is not enabled, return null
      if (!("SIMPLE_SSO_NO_LOGIN" in process.env)) return null; // if the no login config is not set, return null
      if (!("SIMPLE_SSO_NO_LOGIN_REDIRECT" in process.env)) return null; // if the no login redirect is not set, return null

      try {
        let url = new URL(process.env.SIMPLE_SSO_NO_LOGIN_REDIRECT ?? "");
        return url.toString();
      } catch {}

      // if the no login redirect is not a valid URL or is not set, return null
      return null;
    },
  },
};

synchronizeWrites(
  SystemSettings,
  ["_updateSettings"],
  (updates: Record<string, unknown> = {}) =>
    Object.prototype.hasOwnProperty.call(updates, "global_system_prompt")
);
