type LimitRun = { configuration?: { disableExecutionLimits?: boolean } | null };
const UNBOUNDED_RECURSION_LIMIT = 1_000_000;

function executionLimitsDisabled(run: LimitRun = {}) {
  return run.configuration?.disableExecutionLimits === true;
}

function recursionLimitFor(run: LimitRun, boundedLimit: number) {
  return executionLimitsDisabled(run)
    ? UNBOUNDED_RECURSION_LIMIT
    : boundedLimit;
}

export {
  UNBOUNDED_RECURSION_LIMIT,
  executionLimitsDisabled,
  recursionLimitFor,
};
