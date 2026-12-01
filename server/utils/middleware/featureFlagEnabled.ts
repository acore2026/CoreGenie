import type { Request, Response, NextFunction } from "express";
import { SystemSettings } from "../../models/systemSettings.ts";

// Explicitly check that a specific feature flag is enabled.
// This should match the key in the SystemSetting label.
function featureFlagEnabled(featureFlagKey: string | null = null) {
  return async (_: Request, response: Response, next: NextFunction) => {
    if (!featureFlagKey) return response.sendStatus(401).end();

    const flagValue = (
      await SystemSettings.get({ label: String(featureFlagKey) })
    )?.value;
    if (!flagValue) return response.sendStatus(401).end();

    if (flagValue === "enabled") {
      next();
      return;
    }

    return response.sendStatus(401).end();
  };
}
export { featureFlagEnabled };
