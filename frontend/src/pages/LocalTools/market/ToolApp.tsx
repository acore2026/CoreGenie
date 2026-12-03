import { useEffect, useState, useRef, useMemo } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { api, ApiError } from "@/utils/api";
import "./toolApp.css";
import sdk from "./sdk.js?raw";

export type Listing = {
  title: { zh: string; en: string };
  summary: { zh: string; en: string };
  icon: string;
  author?: string | null;
};
type View = {
  listing: Listing;
  js: string;
  css: string;
  build: string;
  published?: string | null;
  acceptsFiles?: boolean;
};
function documentFor(view: View, lang: string) {
  const script = (sdk + "\n;" + view.js).replace(/<\/script/gi, "<\\/script");
  const style = view.css.replace(/<\/style/gi, "<\\/style");
  return `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; form-action 'none'; base-uri 'none'"><style>body{font:16px system-ui,sans-serif;margin:1rem;color:#18232d}button,input,textarea,select{font:inherit}*,*::before,*::after{box-sizing:border-box}button{cursor:pointer}textarea{max-width:100%}${style}</style></head><body><div id="root"></div><script>${script}</script></body></html>`;
}

function ToolFrame({
  view,
  endpoint,
  lang,
}: {
  view: View;
  endpoint: string;
  lang: "zh" | "en";
}) {
  const frame = useRef<HTMLIFrameElement>(null);
  const doc = useMemo(() => documentFor(view, lang), [view.js, view.css, lang]);
  useEffect(() => {
    const active = new Map<string, AbortController>();
    const receive = async (event: MessageEvent) => {
      if (
        event.source !== frame.current?.contentWindow ||
        event.origin !== "null"
      )
        return;
      const msg = event.data;
      if (!msg || typeof msg.id !== "string" || msg.id.length > 100) return;
      if (msg.kind === "tool-cancel") {
        active.get(msg.id)?.abort();
        return;
      }
      if (
        msg.kind !== "tool-invoke" ||
        typeof msg.operation !== "string" ||
        active.has(msg.id)
      )
        return;
      const controller = new AbortController();
      active.set(msg.id, controller);
      const reply = (value: object) => {
        if (!controller.signal.aborted)
          frame.current?.contentWindow?.postMessage(
            { ...value, kind: "tool-result", id: msg.id },
            "*"
          );
      };
      try {
        reply(
          await api.post<object>(
            endpoint,
            {
              build: view.build,
              operation: msg.operation,
              input: msg.input,
              files: msg.files,
            },
            { signal: controller.signal }
          )
        );
      } catch (err) {
        reply({
          error: err instanceof Error ? err.message : String(err),
          code:
            err instanceof ApiError &&
            err.data &&
            typeof err.data === "object" &&
            "code" in err.data
              ? err.data.code
              : "FAILED",
        });
      } finally {
        active.delete(msg.id);
      }
    };
    window.addEventListener("message", receive);
    return () => {
      window.removeEventListener("message", receive);
      for (const controller of active.values()) controller.abort();
    };
  }, [endpoint, view.build]);
  return (
    <iframe
      ref={frame}
      sandbox="allow-scripts allow-forms allow-downloads"
      className="min-h-96 w-full flex-1 bg-white"
      title={view.listing.title[lang]}
      srcDoc={doc}
    />
  );
}

function OpenApp({ id, preview }: { id: string; preview: boolean }) {
  const { i18n } = useTranslation();
  const lang = i18n.language.startsWith("en") ? "en" : "zh";
  const en = lang === "en";
  const [view, setView] = useState<View | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const base = "/tool-apps/" + encodeURIComponent(id);
  const query = preview ? "?preview=1" : "";
  useEffect(() => {
    const controller = new AbortController();
    api
      .get<View>(base + query, { signal: controller.signal })
      .then((data) => {
        if (!controller.signal.aborted) setView(data);
      })
      .catch((err) => {
        if (!controller.signal.aborted) setError(err.message);
      });
    return () => controller.abort();
  }, [base, query]);
  async function change(action: "publish" | "withdraw") {
    if (!view) return;
    setBusy(true);
    setError("");
    try {
      await api.post(base + "/" + action, {
        build: action === "publish" ? view.build : view.published,
      });
      setView({ ...view, published: action === "publish" ? view.build : null });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="tool-app-host flex flex-col bg-theme-bg-chat text-theme-text-primary">
      <header className="flex flex-wrap items-center gap-3 border-b border-theme-sidebar-border px-4 py-3">
        <Link className="underline" to="/tools">
          {en ? "Tools" : "工具箱"}
        </Link>
        {view && (
          <>
            <img alt="" width="32" height="32" src={view.listing.icon} />
            <h1 className="text-lg font-semibold">
              {view.listing.title[lang]}
            </h1>
          </>
        )}
        {preview && view && (
          <div className="flex flex-wrap items-center gap-3 md:ml-auto">
            <span>{en ? "Author preview" : "作者预览"}</span>
            {view.published && (
              <Link className="underline" to={"/tools/apps/" + id}>
                {en ? "Open published tool" : "打开市场版"}
              </Link>
            )}
            {view.published !== view.build && (
              <button
                className="rounded-md bg-primary-button px-3 py-2 text-white"
                disabled={busy}
                onClick={() => change("publish")}
              >
                {view.published
                  ? en
                    ? "Publish update"
                    : "更新市场工具"
                  : en
                    ? "Publish to market"
                    : "发布到市场"}
              </button>
            )}
            {view.published && (
              <button disabled={busy} onClick={() => change("withdraw")}>
                {en ? "Unlist" : "下架"}
              </button>
            )}
          </div>
        )}
      </header>
      {view?.acceptsFiles && (
        <p className="border-b border-theme-sidebar-border px-4 py-1 text-sm text-theme-text-secondary">
          {en
            ? "Files used by an operation are processed in the server sandbox."
            : "提交操作时，所选文件会送到服务器沙箱处理。"}
        </p>
      )}
      {error && (
        <p className="p-3" role="alert">
          {error}
        </p>
      )}
      {!error && !view && (
        <p className="p-3" role="status">
          {en ? "Loading tool…" : "正在加载工具…"}
        </p>
      )}
      {view && (
        <ToolFrame
          view={view}
          endpoint={base + "/invoke" + query}
          lang={lang}
        />
      )}
    </main>
  );
}
export default function ToolApp() {
  const { id = "" } = useParams();
  const [search] = useSearchParams();
  const preview = search.get("preview") === "1";
  return <OpenApp key={id + preview} id={id} preview={preview} />;
}
