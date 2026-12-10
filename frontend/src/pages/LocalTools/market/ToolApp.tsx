import { useEffect, useState, useRef, useMemo } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { ArrowRight, Storefront } from "@phosphor-icons/react";
import { useTranslation } from "react-i18next";
import ToolPage, { control } from "../ToolPage";
import ToolLogo from "../ToolLogo";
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
      className="tool-app-frame block h-[68dvh] min-h-96 w-full rounded-lg border border-theme-sidebar-border bg-white"
      title={view.listing.title[lang]}
      srcDoc={doc}
    />
  );
}

function OpenApp({ id, preview }: { id: string; preview: boolean }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language.startsWith("en") ? "en" : "zh";
  const en = lang === "en";
  const [view, setView] = useState<View | null>(null);
  const [pending, setPending] = useState<"publish" | "withdraw" | null>(null);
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
    if (!view || pending) return;
    setPending(action);
    setError("");
    try {
      await api.post(base + "/" + action, {
        build: action === "publish" ? view.build : view.published,
      });
      setView({ ...view, published: action === "publish" ? view.build : null });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setPending(null);
    }
  }
  const isPublished = Boolean(view?.published && view.published === view.build);
  return (
    <ToolPage
      heading={
        view
          ? {
              icon: <ToolLogo src={view.listing.icon} />,
              title: view.listing.title[lang],
              description: view.listing.summary[lang],
              author: view.listing.author,
            }
          : undefined
      }
    >
      {preview && view && (
        <section
          aria-labelledby="tool-preview-publish-title"
          className="mb-4 rounded-xl border border-[#504651] bg-[#302c32] p-4 light:border-[#dfd5e0] light:bg-[#f6f2f5] sm:p-5"
        >
          <div className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-3 lg:grid-cols-[auto_minmax(0,1fr)_auto]">
            <span
              aria-hidden="true"
              className="flex h-12 w-12 items-center justify-center rounded-xl bg-[#493d4d] text-[#e2c7e7] light:bg-[#e9dfea] light:text-[#694675]"
            >
              <Storefront size={26} weight="duotone" />
            </span>
            <div className="min-w-0">
              <span className="text-xs font-semibold text-[#e2c7e7] light:text-[#694675]">
                {t("tool_market.author_preview")}
              </span>
              <h2
                id="tool-preview-publish-title"
                className="text-lg font-bold leading-tight"
              >
                {t(
                  isPublished
                    ? "tool_market.banner_published"
                    : view.published
                      ? "tool_market.banner_update"
                      : "tool_market.banner_publish"
                )}
              </h2>
              <p className="mt-1 text-sm leading-5 text-theme-text-secondary">
                {t(
                  isPublished
                    ? "tool_market.banner_published_detail"
                    : view.published
                      ? "tool_market.banner_update_detail"
                      : "tool_market.banner_publish_detail"
                )}
              </p>
            </div>
            {!isPublished && (
              <button
                type="button"
                disabled={pending !== null}
                onClick={() => void change("publish")}
                className="col-span-2 inline-flex min-h-11 items-center justify-center gap-2 rounded-lg bg-[#d9bde0] px-4 text-sm font-semibold text-[#38283e] hover:bg-[#e7d1ec] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-violet-400 disabled:opacity-60 light:bg-[#694675] light:text-white light:hover:bg-[#573660] lg:col-span-1"
              >
                {t(
                  pending === "publish"
                    ? "tool_market.publishing"
                    : view.published
                      ? "tool_market.publish_update"
                      : "tool_market.publish"
                )}
                <ArrowRight size={16} weight="bold" aria-hidden="true" />
              </button>
            )}
          </div>
          {view.published && (
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <Link
                className={control}
                to={"/tools/apps/" + encodeURIComponent(id)}
              >
                {t("tool_market.open_published")}
              </Link>
              <button
                type="button"
                className={control}
                disabled={pending !== null}
                onClick={() => void change("withdraw")}
              >
                {t(
                  pending === "withdraw"
                    ? "tool_market.withdrawing"
                    : "tool_market.unlist"
                )}
              </button>
            </div>
          )}
        </section>
      )}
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
    </ToolPage>
  );
}
export default function ToolApp() {
  const { id = "" } = useParams();
  const [search] = useSearchParams();
  const preview = search.get("preview") === "1";
  return <OpenApp key={id + preview} id={id} preview={preview} />;
}
