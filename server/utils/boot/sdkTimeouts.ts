import { createRequire } from "node:module";
import path from "node:path";
import { serverRoot } from "../paths.mts";

const defaultTimeoutMs = 600_000;
function integerSetting(name: string, fallback: number, minimum: number) {
  const raw = process.env[name];
  if (!raw) return fallback;
  const value = Number(raw);
  if (Number.isSafeInteger(value) && value >= minimum) return value;
  console.warn(`[SDK] Invalid ${name}. Using ${fallback}.`);
  return fallback;
}

export function sdkRequestOptions() {
  return {
    timeout: integerSetting("ANYTHINGLLM_FETCH_TIMEOUT", defaultTimeoutMs, 1),
    maxRetries: integerSetting("ANYTHINGLLM_MAX_RETRIES", 0, 0),
  };
}

interface OptionalTransport {
  EnvHttpProxyAgent: new (options: {
    headersTimeout: number;
    bodyTimeout: number;
  }) => object;
  getGlobalDispatcher(): object;
  setGlobalDispatcher(dispatcher: object): void;
}

export function configureFetchTimeout() {
  // Node's built-in fetch also works in installations without a separate undici package.
  try {
    const load = createRequire(path.join(serverRoot, "package.json"));
    const {
      EnvHttpProxyAgent,
      getGlobalDispatcher,
      setGlobalDispatcher,
    }: OptionalTransport = load("undici");
    if (getGlobalDispatcher() instanceof EnvHttpProxyAgent) return;
    const { timeout } = sdkRequestOptions();
    setGlobalDispatcher(
      new EnvHttpProxyAgent({ headersTimeout: timeout, bodyTimeout: timeout })
    );
  } catch (error) {
    console.warn(
      "[SDK] Using the existing fetch dispatcher.",
      error instanceof Error ? error.message.split("\n")[0] : error
    );
  }
}
