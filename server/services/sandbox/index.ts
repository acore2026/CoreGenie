import { serverRoot } from "../../utils/paths.mts";
import fs from "node:fs";
import fsp from "node:fs/promises";
import net from "node:net";
import path from "node:path";
import { randomUUID } from "node:crypto";

const MAX_RESPONSE_BYTES = 8 * 1024 * 1024;

export interface SandboxResult {
  ok: true;
  exitCode: number;
  stdout?: string;
  stderr?: string;
  timedOut?: boolean;
  truncated?: boolean;
}
interface SandboxRequest {
  language: string;
  toolId?: string;
  build?: string;
  code: string;
  workspaceId: number;
  invocationId?: string;
  timeoutSeconds?: number;
  skill?: {
    name: string;
    scope: string;
    revision?: number | string;
    [key: string]: unknown;
  } | null;
}
class SandboxClient {
  socketPath() {
    return (
      process.env.SANDBOX_BROKER_SOCKET ||
      path.join(
        process.env.STORAGE_DIR || path.resolve(serverRoot, "storage"),
        "sandbox",
        "run.sock"
      )
    );
  }

  tokenPath() {
    return (
      process.env.SANDBOX_BROKER_TOKEN_FILE ||
      path.join(
        process.env.STORAGE_DIR || path.resolve(serverRoot, "storage"),
        "sandbox",
        "token"
      )
    );
  }

  isToolAvailable() {
    if (process.env.NODE_ENV === "test") return true;
    return fs.existsSync(this.socketPath()) && fs.existsSync(this.tokenPath());
  }

  async run({
    language,
    code,
    workspaceId,
    invocationId,
    timeoutSeconds,
    skill = null,
    toolId,
    build,
  }: SandboxRequest): Promise<SandboxResult> {
    const token = (await fsp.readFile(this.tokenPath(), "utf8")).trim();
    if (!token) throw new Error("Sandbox broker token is empty");

    const payload = JSON.stringify({
      token,
      toolId,
      build,
      language,
      code,
      workspaceId,
      // Subagent tool-call IDs use the provider's `call_...` format. The
      // broker uses UUIDs for runner names, so give those calls a fresh UUID.
      invocationId:
        /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
          String(invocationId || "")
        )
          ? invocationId
          : randomUUID(),
      timeoutSeconds,
      queueTimeoutSeconds: 120,
      skill,
    });

    return new Promise<SandboxResult>((resolve, reject) => {
      const socket = net.createConnection({ path: this.socketPath() });
      const chunks: string[] = [];
      const limit = ["tool-app", "hosted-app"].includes(language)
        ? 24 * 1024 * 1024
        : MAX_RESPONSE_BYTES;
      let settled = false;
      const clientTimeoutMs = ((Number(timeoutSeconds) || 900) + 150) * 1_000;

      const finish = <T>(callback: (value: T) => void, value: T) => {
        if (settled) return;
        settled = true;
        socket.destroy();
        callback(value);
      };

      socket.setTimeout(clientTimeoutMs);
      socket.on("connect", () => socket.write(`${payload}\n`));
      socket.setEncoding("utf8");
      let bytes = 0;
      socket.on("data", (chunk: string) => {
        bytes += Buffer.byteLength(chunk);
        if (bytes > limit) {
          finish(
            reject,
            new Error("Sandbox broker response exceeded its limit")
          );
          return;
        }

        const newline = chunk.indexOf("\n");
        chunks.push(newline === -1 ? chunk : chunk.slice(0, newline));
        if (newline === -1) return;
        try {
          const result = JSON.parse(chunks.join(""));
          if (!result?.ok) {
            const error = new Error(
              result?.error || "Sandbox execution failed"
            );
            if (typeof result?.code === "string")
              Object.assign(error, { code: result.code });
            if (typeof result?.retryable === "boolean")
              Object.assign(error, { retryable: result.retryable });
            return finish(reject, error);
          }
          finish(resolve, result);
        } catch {
          finish(reject, new Error("Sandbox broker returned invalid JSON"));
        }
      });
      socket.on("timeout", () =>
        finish(reject, new Error("Sandbox broker request timed out"))
      );
      socket.on("error", (error) => finish(reject, error));
      socket.on("end", () => {
        if (!settled)
          finish(reject, new Error("Sandbox broker closed without a response"));
      });
    });
  }
}

export const sandbox = new SandboxClient();
