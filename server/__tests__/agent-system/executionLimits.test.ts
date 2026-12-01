import { describe, expect, it } from "vitest";

import {
  UNBOUNDED_RECURSION_LIMIT,
  executionLimitsDisabled,
  recursionLimitFor,
} from "../../agent-system/executionLimits.ts";

describe("Agent execution limit override", () => {
  it("keeps the configured bound by default", () => {
    const run = { configuration: {} };

    expect(executionLimitsDisabled(run)).toBe(false);
    expect(recursionLimitFor(run, 800)).toBe(800);
  });

  it("uses a practical unbounded recursion limit when enabled", () => {
    const run = { configuration: { disableExecutionLimits: true } };

    expect(executionLimitsDisabled(run)).toBe(true);
    expect(recursionLimitFor(run, 800)).toBe(UNBOUNDED_RECURSION_LIMIT);
  });
});
