import { useEffect, useState, useRef, useMemo } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { isMobile } from "react-device-detect";
import { ArrowLeft } from "@phosphor-icons/react";
import Sidebar, { SidebarMobileHeader } from "@/components/Sidebar";
import LanguageToggle from "@/components/LanguageToggle";
import paths from "@/utils/paths";
import { control } from "../proposalControls";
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
      className="min-h-96 w-full flex-1 rounded-xl border border-theme-sidebar-border bg-white"
      title={view.listing.title[lang]}
      srcDoc={doc}
    />
  );
}

function OpenApp({ id, preview }: { id: string; preview: boolean }) {
  const { i18n, t } = useTranslation();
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
    <div className="tool-app-host flex w-full overflow-hidden bg-theme-bg-chat text-theme-text-primary">
      {isMobile ? <SidebarMobileHeader /> : <Sidebar />}
      <main
        className={`flex min-w-0 flex-1 flex-col overflow-y-auto px-4 pb-4 md:px-8 ${isMobile ? "pt-20" : "pt-6"}`}
      >
        <header className="mb-4 flex shrink-0 flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Link
              className={`${control} inline-flex items-center gap-2 text-theme-text-secondary`}
              to={paths.tools()}
            >
              <ArrowLeft size={16} />
              {t("local_tools.back_to_tools")}
            </Link>
            <LanguageToggle />
          </div>
          {view && (
            <div className="flex min-w-0 items-start gap-3">
              <img
                alt=""
                width="40"
                height="40"
                className="shrink-0 rounded-lg"
                src={view.listing.icon}
              />
              <div className="min-w-0 break-words">
                <h1 className="text-2xl font-semibold">
                  {view.listing.title[lang]}
                </h1>
                <p className="mt-1 text-sm text-theme-text-secondary">
                  {view.listing.summary[lang]}
                </p>
              </div>
            </div>
          )}
          {preview && view && (
            <div className="flex flex-wrap items-center gap-3">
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
          <p className="mb-2 text-sm text-theme-text-secondary">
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
    </div>
  );
}
export default function ToolApp() {
  const { id = "" } = useParams();
  const [search] = useSearchParams();
  const preview = search.get("preview") === "1";
  return <OpenApp key={id + preview} id={id} preview={preview} />;
}
