import { ImportLog, useImport } from "./ImportLog";
import { useState, type ReactNode } from "react";
import {
  CloudArrowUp,
  CheckCircle,
  ArrowSquareOut,
  DownloadSimple,
  Copy,
} from "@phosphor-icons/react";
import { api, cleanHeaders, errorMessage } from "@/utils/api";
import { API_BASE } from "@/utils/constants";
import { baseHeaders } from "@/utils/request";
import { copyTextToClipboard } from "@/utils/clipboard";
import t from "@/locales/zh/apps";

type Run = (action: () => Promise<void>) => Promise<void>;
type Report = {
  summary: string;
  changed: string[];
  ai: boolean;
  repaired: boolean;
  spec: {
    runtime: keyof typeof t.runtimes;
    llm?: boolean;
    entry?: string;
    port?: number;
    tests?: { method: string; path: string; pptx?: boolean }[];
  };
};
export type Preview = { slug: string; url: string; report: Report };

async function download(route: string, name: string) {
  const response = await fetch(API_BASE + "/apps/" + route, {
    headers: cleanHeaders({ ...baseHeaders() }),
  });
  if (!response.ok) throw Error(t.failedDownload);
  const a = document.createElement("a");
  a.href = URL.createObjectURL(await response.blob());
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}
export function DevelopmentGuide({
  run,
  guide,
}: {
  run: Run;
  guide: { version: number; prompt: string; text: string };
}) {
  const [copied, setCopied] = useState(false);
  return (
    <>
      <p>{t.guideIntro}</p>
      <div className="my-3 flex flex-wrap gap-2">
        <button
          className="primary"
          onClick={() =>
            run(async () => {
              await copyTextToClipboard(guide.prompt);
              setCopied(true);
            })
          }
        >
          <Copy size={18} />
          {copied ? t.promptCopied : t.copyPrompt}
        </button>
        <button onClick={() => run(() => download("example", "ppt.zip"))}>
          <DownloadSimple size={18} />
          {t.sample}
        </button>
      </div>
      <section className="my-4 rounded-xl border border-theme-sidebar-border p-3">
        <h3 className="font-semibold">{t.modelTitle}</h3>
        <p className="my-2">{t.modelIntro}</p>
        <button onClick={() => run(() => download("example?llm=1", "llm.zip"))}>
          <DownloadSimple size={18} />
          {t.modelExample}
        </button>
      </section>
      <details>
        <summary>
          {t.contract} v{guide.version}
        </summary>
        <div className="max-h-60 overflow-auto whitespace-pre-wrap text-theme-text-secondary">
          {guide.text}
        </div>
      </details>
      <details>
        <summary>{t.prompt}</summary>
        <pre className="max-h-48 overflow-y-auto">{guide.prompt}</pre>
      </details>
      <div className="mt-4 border-t border-theme-sidebar-border pt-3">
        <p>{t.tryWindows}</p>
        <button
          onClick={() =>
            run(() => download("example?legacy=1", "windows-ppt.zip"))
          }
        >
          <DownloadSimple size={18} />
          {t.windows}
        </button>
      </div>
    </>
  );
}

function PythonCheck() {
  const [checking, setChecking] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; message: string }>();
  async function check() {
    setChecking(true);
    setResult(undefined);
    try {
      const { message } = await api.post<{ message: string }>(
        "/apps/check-python"
      );
      setResult({ ok: true, message });
    } catch (e) {
      setResult({ ok: false, message: errorMessage(e, t.error) });
    } finally {
      setChecking(false);
    }
  }
  return (
    <div className="mt-2 rounded-lg border border-theme-sidebar-border p-2">
      <div className="flex flex-wrap items-center justify-between gap-1">
        <span className="px-1 text-xs text-theme-text-secondary">
          {t.pythonCheckHint}
        </span>
        <button type="button" onClick={check} disabled={checking}>
          {checking ? t.pythonChecking : t.pythonCheck}
        </button>
      </div>
      {result && (
        <p
          role="status"
          className={
            "px-1 pb-1 text-xs leading-5 " +
            (result.ok
              ? "text-emerald-400 light:text-emerald-800"
              : "text-red-400 light:text-red-700")
          }
        >
          {result.message}
        </p>
      )}
    </div>
  );
}

export default function ImportProject({
  run,
  creating,
  target,
  children,
  publish,
  busy,
}: {
  run: Run;
  creating: boolean;
  target?: string;
  children: ReactNode;
  publish: (data: FormData, target?: string) => Promise<void>;
  busy: boolean;
}) {
  const [file, setFile] = useState<File>();
  const [idea, setIdea] = useState("");
  const [ai, setAi] = useState(true);
  const { job, id, select, error, retry, previous, forget } = useImport(
    target || (creating ? "idea" : "new")
  );
  const result = job?.preview;
  const updating = job?.target || target;
  const zip = file?.name.toLowerCase().endsWith(".zip");
  const report = result?.report;
  const choose = (value?: File) => {
    setFile(value);
    if (id) select();
  };
  function preview() {
    const data = new FormData();
    if (file) data.set("file", file);
    if (creating) data.set("idea", idea);
    if (ai && zip) data.set("ai", "1");
    if (target) data.set("target", target);
    void run(async () => {
      select((await api.post<{ id: string }>("/apps/imports", data)).id);
    });
  }
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (!result) {
          if (!id) preview();
          return;
        }
        const data = new FormData(event.currentTarget);
        data.set("previewId", result.slug);
        void run(async () => {
          await publish(data, updating);
          forget();
        });
      }}
    >
      {error && (
        <div role="alert">
          {error}
          <button type="button" onClick={retry}>
            {t.retryProgress}
          </button>
        </div>
      )}
      {id && !result ? (
        <>
          {job ? (
            <ImportLog job={job} run={run} />
          ) : (
            !error && <p role="status">{t.waiting}</p>
          )}
          {(error || job?.status === "failed") && (
            <footer>
              <button type="button" onClick={() => select()}>
                {t.again}
              </button>
            </footer>
          )}
        </>
      ) : !result ? (
        <>
          {previous && (
            <button type="button" onClick={() => select(previous)}>
              {t.lastImport}
            </button>
          )}
          {creating ? (
            <label>
              {t.idea}
              <textarea
                value={idea}
                onChange={(e) => setIdea(e.target.value)}
                maxLength={4000}
                placeholder={t.ideaExample}
                rows={5}
                required
                className="rounded-lg border border-theme-sidebar-border bg-theme-bg-chat p-3 focus:ring-2 focus:ring-cyan-500"
              />
            </label>
          ) : (
            <>
              <label
                className="drop"
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  if (!busy) choose(e.dataTransfer.files[0]);
                }}
              >
                <CloudArrowUp size={30} />
                {file?.name || t.file}
                <input
                  className="sr-only"
                  type="file"
                  accept=".html,.htm,.zip"
                  onChange={(e) => choose(e.target.files?.[0])}
                />
              </label>
              <small>{t.hint}</small>
              {(!file || zip) && <PythonCheck />}
              {zip && (
                <>
                  <label className="ai-check">
                    <input
                      type="checkbox"
                      checked={ai}
                      onChange={(e) => setAi(e.target.checked)}
                    />
                    {t.useAI}
                  </label>
                  <small>{ai ? t.aiHint : t.localHint}</small>
                </>
              )}
            </>
          )}
          <small>{t.previewHint}</small>
          <footer>
            <button
              className="primary"
              disabled={busy || (creating ? !idea.trim() : !file)}
            >
              {busy ? t.working : creating ? t.generate : t.checkProject}
            </button>
          </footer>
        </>
      ) : (
        report && (
          <>
            <div className="rounded-xl border border-theme-sidebar-border p-4">
              <div className="flex items-center gap-2 font-semibold">
                <CheckCircle size={20} className="text-emerald-500" />
                {report.ai
                  ? creating
                    ? t.generated
                    : t.aiDone
                  : t.checked} · {t.runtimes[report.spec.runtime]}
              </div>
              {report.spec.llm && (
                <p className="mt-2 text-theme-text-secondary">
                  {t.modelEnabled}
                </p>
              )}
              {report.summary && (
                <p className="my-2 break-words">{report.summary}</p>
              )}
              {report.spec.entry && (
                <small>
                  {t.entry} {report.spec.entry}{" "}
                  {report.spec.port && "· " + report.spec.port}
                </small>
              )}
              {report.spec.tests?.map((test, i) => (
                <div className="break-all font-mono text-xs" key={i}>
                  ✓ {test.method} {test.path} {test.pptx ? t.pptChecked : ""}
                </div>
              ))}
              {report.repaired && <small>{t.repaired}</small>}
              <details>
                <summary>{t.changes}</summary>
                {report.changed.length > 0 && (
                  <pre>{report.changed.join("\n")}</pre>
                )}
                <pre>{JSON.stringify(report.spec, null, 2)}</pre>
              </details>
              <div className="mt-2 flex flex-wrap gap-2">
                <a
                  href={result.url}
                  className="btn primary"
                  target="_blank"
                  rel="noreferrer"
                >
                  {t.previewReady}
                  <ArrowSquareOut size={16} />
                </a>
                <button
                  type="button"
                  onClick={() =>
                    run(() => download(result.slug + "/package", "project.zip"))
                  }
                >
                  {t.exportProject}
                </button>
              </div>
            </div>
            {job && <ImportLog job={job} run={run} />}
            {updating ? (
              <p>
                {t.updateTarget} <strong>{updating}</strong>
              </p>
            ) : (
              children
            )}
            <small>{t.previewHint}</small>
            <footer className="sticky bottom-0 border-t border-theme-sidebar-border bg-theme-bg-chat py-3">
              <button type="button" onClick={() => select()}>
                {t.again}
              </button>
              <button className="primary" disabled={busy}>
                {updating ? t.update : t.confirm}
              </button>
            </footer>
          </>
        )
      )}
    </form>
  );
}
