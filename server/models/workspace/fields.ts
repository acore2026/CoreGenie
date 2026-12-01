import slugifyModule from "slugify";

export const workspaceFields = {
  VALID_CHAT_MODES: ["chat", "query", "automatic"],
  VALID_ACCESS_MODES: ["private", "public_readonly", "public_collaborative"],

  // Used for generic updates so we can validate keys in request body
  // commented fields are not writable, but are available on the db object
  writable: [
    "name",
    // "slug",
    // "vectorTag",
    "openAiTemp",
    "openAiHistory",
    "lastUpdatedAt",
    "similarityThreshold",
    "chatProvider",
    "chatModel",
    "topN",
    "chatMode",
    // "pfpFilename",
    "agentProvider",
    "agentModel",
    "queryRefusalResponse",
    "vectorSearchMode",
    "accessMode",
  ],

  validations: {
    name: (value: unknown) => {
      // If the name is not provided or is not a string then we will use a default name.
      // as the name field is not nullable in the db schema or has a default value.
      if (!value || typeof value !== "string") return "My Workspace";
      return String(value).slice(0, 255);
    },
    openAiTemp: (value: unknown) => {
      if (value === null || value === undefined) return null;
      const temp = parseFloat(String(value));
      if (Number.isNaN(temp) || temp < 0) return null;
      return temp;
    },
    openAiHistory: (value: unknown) => {
      if (value === null || value === undefined) return 20;
      const history = parseInt(String(value));
      if (Number.isNaN(history)) return 20;
      if (history < 0) return 0;
      return history;
    },
    similarityThreshold: (value: unknown) => {
      if (value === null || value === undefined) return 0.25;
      const threshold = parseFloat(String(value));
      if (Number.isNaN(threshold)) return 0.25;
      if (threshold < 0) return 0.0;
      if (threshold > 1) return 1.0;
      return threshold;
    },
    topN: (value: unknown) => {
      if (value === null || value === undefined) return 4;
      const n = parseInt(String(value));
      if (Number.isNaN(n)) return 4;
      if (n < 1) return 1;
      return n;
    },
    chatMode: (value: unknown) => {
      if (
        typeof value !== "string" ||
        !workspaceFields.VALID_CHAT_MODES.includes(value)
      )
        return "automatic";
      return value;
    },
    chatProvider: (value: unknown) => {
      if (!value || typeof value !== "string" || value === "none") return null;
      if (!["openai", "generic-openai"].includes(value))
        throw new Error("Only OpenAI and Generic OpenAI are supported.");
      return String(value);
    },
    chatModel: (value: unknown) => {
      if (!value || typeof value !== "string") return null;
      return String(value);
    },
    agentProvider: (value: unknown) => {
      if (!value || typeof value !== "string" || value === "none") return null;
      if (!["openai", "generic-openai"].includes(value))
        throw new Error("Only OpenAI and Generic OpenAI are supported.");
      return String(value);
    },
    agentModel: (value: unknown) => {
      if (!value || typeof value !== "string") return null;
      return String(value);
    },
    queryRefusalResponse: (value: unknown) => {
      if (!value || typeof value !== "string") return null;
      return String(value);
    },
    openAiPrompt: (value: unknown) => {
      if (!value || typeof value !== "string") return null;
      return String(value);
    },
    vectorSearchMode: (value: unknown) => {
      if (
        !value ||
        typeof value !== "string" ||
        !["default", "rerank"].includes(value)
      )
        return "default";
      return value;
    },
    accessMode: (value: unknown) => {
      if (
        typeof value !== "string" ||
        !workspaceFields.VALID_ACCESS_MODES.includes(value)
      )
        return "private";
      return value;
    },
  },

  /**
   * The default Slugify module requires some additional mapping to prevent downstream issues
   * with some vector db providers and instead of building a normalization method for every provider
   * we can capture this on the table level to not have to worry about it.
   * @param  {...any} args - slugify args for npm package.
   * @returns {string}
   */
  slugify: function (...args: Parameters<typeof slugifyModule>) {
    slugifyModule.extend({
      "+": " plus ",
      "!": " bang ",
      "@": " at ",
      "*": " splat ",
      ".": " dot ",
      ":": "",
      "~": "",
      "(": "",
      ")": "",
      "'": "",
      '"': "",
      "|": "",
    });
    return slugifyModule(...args);
  },

  /**
   * Validate the fields for a workspace update.
   * @param {Object} updates - The updates to validate - should be writable fields
   * @returns {Object} The validated updates. Only valid fields are returned.
   */
  validateFields: function (updates: Record<string, unknown> = {}) {
    const validatedFields: Record<string, unknown> = {};
    const validators: Record<string, (value: unknown) => unknown> =
      this.validations;
    for (const [key, value] of Object.entries(updates)) {
      if (!this.writable.includes(key)) continue;
      if (validators[key]) {
        validatedFields[key] = validators[key](value);
      } else {
        // If there is no validation for the field then we will just pass it through.
        validatedFields[key] = value;
      }
    }
    return validatedFields;
  },
};
