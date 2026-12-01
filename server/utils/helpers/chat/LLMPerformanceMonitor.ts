import { TokenManager } from "../tiktoken.ts";

interface Usage {
  duration?: number;
  completion_tokens?: number;
  prompt_tokens?: number;
}
interface Metrics {
  duration: number;
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
  outputTps: number;
  timestamp?: Date;
  provider?: string;
  model?: string;
}
export interface PerformanceMetrics {
  start: number;
  duration: number;
  metrics: Metrics;
  endMeasurement(usage?: Usage): Metrics;
}
class LLMPerformanceMonitor {
  static tokenManager = new TokenManager();
  /**
   * Counts the tokens in the messages.
   * @param {Array<{content: string}>} messages - the messages sent to the LLM so we can calculate the prompt tokens since most providers do not return this on stream
   * @returns {number}
   */
  static countTokens(messages: { content?: unknown }[] = []) {
    try {
      return this.tokenManager.statsFrom(
        messages.map(({ content }) => ({ content }))
      );
    } catch {
      return 0;
    }
  }
  /**
   * Wraps a function and logs the duration (in seconds) of the function call.
   * If the output contains a `usage.duration` property, it will be used instead of the calculated duration.
   * This allows providers to supply more accurate timing information.
   * @param {Function} func
   * @returns {Promise<{output: any, duration: number}>}
   */
  static measureAsyncFunction<T>(func: PromiseLike<T>) {
    return (async () => {
      const start = Date.now();
      const output = await func; // is a promise
      const end = Date.now();
      const usage =
        output && typeof output === "object" && "usage" in output
          ? output.usage
          : null;
      const duration =
        usage &&
        typeof usage === "object" &&
        "duration" in usage &&
        typeof usage.duration === "number"
          ? usage.duration
          : (end - start) / 1000;
      return { output, duration };
    })();
  }

  /**
   * Wraps a completion stream and and attaches a start time and duration property to the stream.
   * Also attaches an `endMeasurement` method to the stream that will calculate the duration of the stream and metrics.
   * @param {Object} opts
   * @param {Promise<OpenAICompatibleStream>} opts.func
   * @param {Messages} [opts.messages=[]] - the messages sent to the LLM so we can calculate the prompt tokens since most providers do not return this on stream
   * @param {boolean} [opts.runPromptTokenCalculation=true] - whether to run the prompt token calculation to estimate the `prompt_tokens` metric. This is useful for providers that do not return this on stream.
   * @param {string} [opts.modelTag=""] - the tag of the model that was used to generate the stream (eg: gpt-4o, claude-3-5-sonnet, qwen3/72b-instruct, etc.)
   * @param {string} [opts.provider=""] - the class name of the LLM that was used to generate the stream (eg: OpenAI, Anthropic, LMStudio, ApiPie, etc.)
   * @returns {Promise<MonitoredStream>}
   */
  static async measureStream<T extends object>({
    func,
    messages = [],
    runPromptTokenCalculation = true,
    modelTag = "",
    provider = "",
  }: {
    func: T | PromiseLike<T>;
    messages?: { content?: unknown }[];
    runPromptTokenCalculation?: boolean;
    modelTag?: string;
    provider?: string;
  }) {
    const source = await func;
    const start = Date.now();
    const metrics: Metrics = {
      completion_tokens: 0,
      prompt_tokens: runPromptTokenCalculation ? this.countTokens(messages) : 0,
      total_tokens: 0,
      outputTps: 0,
      duration: 0,
      ...(modelTag ? { model: modelTag } : {}),
      ...(provider ? { provider: provider } : {}),
    };

    const stream = Object.assign(source, { start, duration: 0, metrics });
    const endMeasurement = (reportedUsage: Usage = {}) => {
      const end = Date.now();
      const estimatedDuration = (end - stream.start) / 1000;

      // Merge the reported usage with the existing metrics
      // so the math in the metrics object is correct when calculating
      stream.metrics = {
        ...stream.metrics,
        ...reportedUsage,
        duration: reportedUsage?.duration ?? estimatedDuration,
        timestamp: new Date(),
      };

      stream.metrics.total_tokens =
        stream.metrics.prompt_tokens + (stream.metrics.completion_tokens || 0);
      stream.metrics.outputTps =
        stream.metrics.completion_tokens / stream.metrics.duration;
      return stream.metrics;
    };
    return Object.assign(stream, { endMeasurement });
  }
}

export { LLMPerformanceMonitor };
