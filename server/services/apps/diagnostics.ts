import { AppError } from "./storage.ts";

export type Step = {
  stage:
    | "project"
    | "model"
    | "repair"
    | "contract"
    | "sandbox"
    | "test"
    | "preview";
  detail: string;
  state: "running" | "ok" | "warning" | "error" | "skipped";
  at: number;
};
export type Progress = (
  stage: Step["stage"],
  detail: string,
  state?: Step["state"]
) => void;

// Never include provider responses, request headers or application response bodies.
export function redact(value: string) {
  return value
    .replace(/\b[0-9a-f]{48,}\b/gi, "[已隐藏]")
    .replace(/https?:\/\/[^\s"']+/gi, "[地址已隐藏]")
    .replace(/\b(?:sk-[\w-]{8,}|Bearer\s+\S+|Basic\s+\S+)/gi, "[已隐藏]")
    .replace(
      /(?:authorization|cookie|[\w-]*(?:api[_-]?key|password|passwd|token|secret))["']?\s*[:=]\s*[^\n]*/gi,
      "[已隐藏]"
    )
    .replace(
      /(?:[A-Za-z]:[\\/]|\/(?:app|workspace|tmp|root|home|usr|opt|var)\/)[^\s"',]*/g,
      "[路径已隐藏]"
    )
    .slice(0, 2400);
}

export function failure(error: unknown) {
  return error instanceof AppError
    ? redact(error.message)
    : "平台未能完成这一步，请将导入编号发给管理员检查服务日志。";
}

export function modelFailure(error: unknown, configured: boolean) {
  const e = error as {
    status?: number;
    name?: string;
    message?: string;
    cause?: { code?: string };
  };
  const status = Number(e?.status);
  const reason = !configured
    ? "平台模型配置不可用，请管理员检查模型类型、地址和密钥。"
    : status === 401 || status === 403
      ? "模型拒绝访问，请管理员检查平台密钥和模型权限。"
      : status === 429
        ? "模型请求受限，请稍后再试或联系管理员检查额度。"
        : status === 404
          ? "找不到模型或接口，请管理员检查模型名称和服务地址。"
          : status >= 500
            ? "模型服务暂时不可用，请稍后重试。"
            : /context_length|context window|maximum context/i.test(
                  String(e?.message)
                )
              ? "项目内容超过模型上下文限制，请移除不相关的文件后再试。"
              : /timeout|timed out|aborted/i.test(
                    [e?.name, e?.message, e?.cause?.code].join(" ")
                  )
                ? "等待模型响应超时，请稍后重试。"
                : status === 400
                  ? "模型不接受本次请求，请检查模型参数或精简项目后重试。"
                  : "无法连接平台模型，请管理员检查服务地址和网络连通性。";
  return new AppError(
    "AI 未能完成适配" + (status ? "（HTTP " + status + "）" : "。") + reason,
    503
  );
}

export function sandboxFailure(error: unknown) {
  const e = error as { code?: string; message?: string };
  const code = /^[A-Z][A-Z_0-9]{1,48}$/.test(e?.code || "") ? e.code : "";
  const cause = [code, e?.message].join(" ");
  const reason = /image|hosted-app|unsupported language/i.test(cause)
    ? "请管理员检查应用运行镜像和沙箱版本。"
    : /queue|busy|overload|timeout|timed out/i.test(cause)
      ? "沙箱繁忙或响应超时，请稍后重试。"
      : /token|auth|access|EACCES/i.test(cause)
        ? "请管理员检查沙箱凭据和访问权限。"
        : "请管理员检查沙箱服务和连接配置。";
  return new AppError(
    "无法启动 Python 沙箱" + (code ? "（" + code + "）" : "。") + reason,
    503
  );
}

export function testDetail(stderr = "") {
  return redact(
    stderr
      .split("\n")
      .flatMap((line) => {
        const frame = line.match(/File ".*?([\w.-]+\.py)", line (\d+)/);
        if (frame && !/\/usr\/|site-packages|apps_runner\.py/.test(line))
          return [frame[1] + " 第 " + frame[2] + " 行"];
        return /^(?:[\w.]*?(?:Error|Exception|Warning)|SystemExit|[^\n]*not found)[:\s]/.test(
          line.trim()
        )
          ? [line.trim().slice(0, 500)]
          : [];
      })
      .slice(-7)
      .join("\n")
  );
}
