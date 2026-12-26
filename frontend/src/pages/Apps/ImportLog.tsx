import { useEffect, useState, useRef } from "react";
import { userFromStorage } from "@/utils/request";
import { api, errorMessage } from "@/utils/api";
import { copyTextToClipboard } from "@/utils/clipboard";
import t from "@/locales/zh/apps";
import { ChatsCircle, Copy, DownloadSimple } from "@phosphor-icons/react";
import type { Preview } from "./ImportProject";

type Job = {
  id: string;
  target?: string;
  status: "running" | "failed" | "ready";
  error?: string;
  debug?: boolean;
  workspace?: string;
  preview?: Preview;
  steps: {
    at: number;
    stage: keyof typeof t.stages;
    state: keyof typeof t.states;
    detail: string;
  }[];
};

export function useImport(scope: string) {
  const key = "cg-import:" + (userFromStorage()?.id ?? 0) + ":" + scope;
  const [previous, setPrevious] = useState(() => {
    const [time, saved] = (localStorage.getItem(key) || "").split(":");
    return Date.now() - Number(time) < 86400000 ? saved : undefined;
  });
  const [id, setId] = useState(() => {
    const value = new URLSearchParams(location.search).get("import") || "";
    return /^[a-f0-9-]{36}$/.test(value) ? value : "";
  });
  const [job, setJob] = useState<Job>();
  const [error, setError] = useState("");
  const [attempt, retry] = useState(0);
  useEffect(() => {
    if (!id) return;
    let active = true,
      timer: number | undefined;
    async function poll() {
      try {
        const response = await api.get<Job>(
          "/apps/imports/" + encodeURIComponent(id)
        );
        if (!active) return;
        setJob(response);
        if (response.status === "running")
          timer = window.setTimeout(poll, 1000);
      } catch (e) {
        if (active) setError(errorMessage(e, t.error));
      }
    }
    void poll();
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [id, attempt]);
  function select(value = "") {
    const url = new URL(location.href);
    if (value) {
      url.searchParams.set("import", value);
      if (previous !== value) {
        const record = Date.now() + ":" + value;
        setPrevious(value);
        localStorage.setItem(key, record);
      }
    } else url.searchParams.delete("import");
    history.replaceState(history.state, "", url);
    setError("");
    setJob(undefined);
    setId(value);
  }
  return {
    id,
    job,
    select,
    previous,
    forget: () => {
      if (previous === id) localStorage.removeItem(key);
    },
    error,
    retry: () => {
      setError("");
      retry((n) => n + 1);
    },
  };
}

export function ImportLog({
  job,
  run,
}: {
  job: Job;
  run: (action: () => Promise<void>) => Promise<void>;
}) {
  const [copied, setCopied] = useState(false);
  const failed = job.status === "failed";
  const running = job.status === "running";
  const last = job.steps.at(-1);
  const list = useRef<HTMLOListElement>(null);
  useEffect(() => {
    if (list.current) list.current.scrollTop = list.current.scrollHeight;
  }, [job.steps.length]);
  const lines = job.steps.map((s) =>
    [
      new Date(s.at).toLocaleTimeString("zh-CN", { hour12: false }),
      t.stages[s.stage],
      t.states[s.state],
      s.detail,
    ].join(" · ")
  );
  const text = [t.record + " " + job.id, ...lines, job.error]
    .filter(Boolean)
    .join("\n");
  const warning = job.steps.find((s) => s.state === "warning");
  function download() {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(
      new Blob([text], { type: "text/plain;charset=utf-8" })
    );
    a.download = "import-" + job.id + ".txt";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 30000);
  }
  return (
    <section className="my-3 min-w-0 [overflow-wrap:anywhere]">
      {warning && (
        <p className="mb-2 text-amber-300 light:text-amber-800">
          {warning.detail}
        </p>
      )}
      {running && (
        <div role="status" className="rounded-xl bg-cyan-500/10 p-3">
          {last ? t.stages[last.stage] + " · " + last.detail : t.waiting}
        </div>
      )}
      {failed && (
        <div
          role="alert"
          className="rounded-xl border border-red-400/40 bg-red-400/5 p-3"
        >
          <strong className="text-red-400 light:text-red-700">
            {last && t.stages[last.stage] + " · "}
            {t.importFailed}
          </strong>
          <p className="mt-1 whitespace-pre-wrap">{job.error}</p>
        </div>
      )}
      <details open={failed || running}>
        <summary className="font-medium">
          {t.log} · {lines.length}
        </summary>
        <ol
          ref={list}
          className="max-h-56 space-y-2 overflow-y-auto rounded-lg bg-theme-sidebar-item-hover p-3 text-xs"
        >
          {job.steps.map((s, i) => (
            <li key={i} className="whitespace-pre-wrap leading-5">
              <div
                className={
                  s.state === "error"
                    ? "text-red-400 light:text-red-700"
                    : s.state === "warning"
                      ? "text-amber-300 light:text-amber-800"
                      : "text-theme-text-secondary"
                }
              >
                {new Date(s.at).toLocaleTimeString("zh-CN", { hour12: false })}{" "}
                · {t.stages[s.stage]} · {t.states[s.state]}
              </div>
              {s.detail}
            </li>
          ))}
        </ol>
        <small>
          {t.record} {job.id}
        </small>
      </details>
      {!running && (
        <div className="flex flex-wrap items-center gap-1">
          {(job.debug || job.workspace) && (
            <button
              className={failed ? "primary" : ""}
              type="button"
              onClick={() =>
                run(async () => {
                  const { url } = await api.post<{ url: string }>(
                    "/apps/imports/" + job.id + "/debug"
                  );
                  location.assign(url);
                })
              }
            >
              <ChatsCircle size={18} />
              {job.workspace ? t.resumeDebug : t.debug}
            </button>
          )}
          <button
            type="button"
            onClick={() =>
              run(async () => {
                await copyTextToClipboard(text);
                setCopied(true);
              })
            }
          >
            <Copy size={16} />
            {copied ? t.logCopied : t.copyLog}
          </button>
          <button type="button" onClick={download}>
            <DownloadSimple size={16} />
            {t.downloadLog}
          </button>
        </div>
      )}
      {job.debug && !job.workspace && <small>{t.debugHint}</small>}
      <small>{t.importExpiry}</small>
    </section>
  );
}
