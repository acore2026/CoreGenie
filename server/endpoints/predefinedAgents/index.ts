import type { Router } from "express";
import {
  activeToolOptions,
  cleanExamplePrompts,
  validateAgentPayload,
} from "./validation.ts";
import { registerPredefinedAgentCoreEndpoints } from "./agents.ts";
import { registerPredefinedSkillsAndTasksEndpoints } from "./skillsAndTasks.ts";

function predefinedAgentEndpoints(app: Router): void {
  if (!app) return;
  registerPredefinedAgentCoreEndpoints(app);
  registerPredefinedSkillsAndTasksEndpoints(app);
}

export {
  activeToolOptions,
  cleanExamplePrompts,
  predefinedAgentEndpoints,
  validateAgentPayload,
};
