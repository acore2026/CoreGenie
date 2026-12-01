export const settingsFields = {
  /** A default system prompt that is used when no other system prompt is set or available to the function caller. */
  saneDefaultSystemPrompt:
    "Given the following conversation, relevant context, and a follow up question, reply with an answer to the current question the user is asking. Return only your response to the question given the above information following the users instructions as needed.",
  protectedFields: ["multi_user_mode", "hub_api_key", "onboarding_complete"],
  publicFields: [
    "footer_data",
    "support_email",
    "text_splitter_chunk_size",
    "text_splitter_chunk_overlap",
    "max_embed_chunk_size",
    "agent_search_provider",
    "agent_sql_connections",
    "default_agent_skills",
    "disabled_agent_skills",
    "disabled_filesystem_skills",
    "disabled_create_files_skills",
    "imported_agent_skills",
    "agent_clarifying_questions_enabled",
    "agent_clarifying_questions_max_per_turn",
    "agent_execution_limits_disabled",
    "agent_skill_tool_restrictions_enabled",
    "agent_context_compaction_enabled",
    "custom_app_name",
    "feature_flags",
    "meta_page_title",
    "meta_page_favicon",
    "memory_enabled",
    "memory_auto_extraction",
    "public_registration_enabled",
    "default_predefined_agent_id",
    "global_system_prompt",
    "lightweight_model_provider",
    "lightweight_model_name",
  ],
  supportedFields: [
    "logo_filename",
    "footer_data",
    "support_email",

    "text_splitter_chunk_size",
    "text_splitter_chunk_overlap",
    "agent_search_provider",
    "default_agent_skills",
    "disabled_agent_skills",
    "disabled_filesystem_skills",
    "disabled_create_files_skills",
    "agent_sql_connections",
    "agent_clarifying_questions_enabled",
    "agent_clarifying_questions_max_per_turn",
    "agent_execution_limits_disabled",
    "agent_skill_tool_restrictions_enabled",
    "agent_context_compaction_enabled",
    "custom_app_name",
    "default_predefined_agent_id",
    "global_system_prompt",
    "lightweight_model_provider",
    "lightweight_model_name",

    // Meta page customization
    "meta_page_title",
    "meta_page_favicon",

    // beta feature flags
    "experimental_live_file_sync",

    // Hub settings
    "hub_api_key",

    // Memory/Personalization
    "memory_enabled",
    "memory_auto_extraction",
    "public_registration_enabled",
  ],
};
