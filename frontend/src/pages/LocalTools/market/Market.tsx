import { useEffect, useState } from "react";
import { ArrowRight, Flask, Storefront } from "@phosphor-icons/react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { api, ApiError, errorMessage } from "@/utils/api";
import type { Listing } from "./ToolApp";
interface Draft {
  id: string;
  draftListing: Listing;
  preview: string;
  published: string | null;
}

export default function Market() {
  const { t, i18n } = useTranslation();
  const lang = i18n.language.startsWith("en") ? "en" : "zh";
  const [apps, setApps] = useState<Array<{
    id: string;
    listing: Listing;
    publishedAt: string;
  }> | null>(null);
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [error, setError] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [publishingId, setPublishingId] = useState<string | null>(null);
  const [publishFeedback, setPublishFeedback] = useState<{
    id: string;
    error?: string;
  } | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    api
      .get<NonNullable<typeof apps>>("/tool-apps", {
        signal: controller.signal,
      })
      .then((data) => {
        if (!controller.signal.aborted) setApps(data);
      })
      .catch((err) => {
        if (!controller.signal.aborted) setError(err.message);
      });
    api
      .get<typeof drafts>("/tool-apps/mine", { signal: controller.signal })
      .then((data) => {
        if (!controller.signal.aborted) setDrafts(data);
      })
      .catch((err) => {
        if (!controller.signal.aborted) setError(err.message);
      });
    return () => controller.abort();
  }, [refresh]);

  async function publish({ id, preview }: Draft) {
    if (publishingId || !preview) return;
    setPublishingId(id);
    setError("");
    setPublishFeedback(null);
    try {
      await api.post("/tool-apps/" + encodeURIComponent(id) + "/publish", {
        build: preview,
      });
      setDrafts((current) =>
        current.map((draft) =>
          draft.id === id ? { ...draft, published: preview } : draft
        )
      );
      setPublishFeedback({ id });
      setRefresh((current) => current + 1);
    } catch (err) {
      const conflict = err instanceof ApiError && err.status === 409;
      setPublishFeedback({
        id,
        error: conflict
          ? t("tool_market.preview_changed")
          : errorMessage(err, t("tool_market.publish_failed")),
      });
      if (conflict) setRefresh((current) => current + 1);
    } finally {
      setPublishingId(null);
    }
  }

  return (
    <section className="mt-8" aria-labelledby="market-title">
      <h2 id="market-title" className="text-lg font-semibold">
        {lang === "en" ? "Tool market" : "工具市场"}
      </h2>
      {error && <p role="alert">{error}</p>}
      {apps?.length === 0 && (
        <p className="mt-3 text-sm">
          {lang === "en" ? "No tools published yet." : "还没有已发布的工具。"}
        </p>
      )}
      <ul className="mt-3 grid gap-4 md:grid-cols-2">
        {apps?.map(({ id, listing, publishedAt }) => (
          <li key={id}>
            <Link
              className="flex h-full items-start gap-3 rounded-xl border border-theme-sidebar-border p-4 hover:bg-theme-sidebar-item-hover"
              to={"/tools/apps/" + id}
            >
              <img
                width="48"
                height="48"
                className="rounded-lg"
                alt=""
                src={listing.icon}
              />
              <div>
                <h3 className="font-semibold">{listing.title[lang]}</h3>
                <p className="mt-1 text-sm text-theme-text-secondary">
                  {listing.summary[lang]}
                </p>
                <p className="mt-3 text-xs text-theme-text-secondary">
                  {listing.author ||
                    (lang === "en" ? "Workspace author" : "工作区作者")}{" "}
                  ·{" "}
                  {new Date(publishedAt).toLocaleDateString(
                    lang === "en" ? "en-GB" : "zh-CN"
                  )}
                </p>
              </div>
            </Link>
          </li>
        ))}
      </ul>
      {drafts.length > 0 && (
        <section className="mt-8" aria-labelledby="my-previews-title">
          <h2
            id="my-previews-title"
            className="flex items-center gap-2 text-lg font-semibold"
          >
            <Flask
              size={20}
              aria-hidden="true"
              className="text-violet-300 light:text-violet-700"
            />
            {t("tool_market.my_previews")}
          </h2>
          <ul className="mt-3 grid gap-4 md:grid-cols-2">
            {drafts.map((draft) => {
              const { id, draftListing, preview, published } = draft;
              const isCurrent = Boolean(preview && published === preview);
              const toolPath = "/tools/apps/" + encodeURIComponent(id);
              const feedback =
                publishFeedback?.id === id ? publishFeedback : null;
              return (
                <li
                  key={id}
                  className="flex min-w-0 flex-col rounded-xl border border-violet-400/30 bg-violet-500/[0.08] p-4 light:border-violet-200 light:bg-violet-50/80"
                >
                  <div className="flex items-start gap-3">
                    <img
                      width="48"
                      height="48"
                      className="h-12 w-12 shrink-0 rounded-lg"
                      alt=""
                      src={draftListing.icon}
                    />
                    <div className="min-w-0">
                      <span className="text-xs font-medium text-violet-300 light:text-violet-700">
                        {t(
                          isCurrent
                            ? "tool_market.current"
                            : published
                              ? "tool_market.update_ready"
                              : "tool_market.unpublished"
                        )}
                      </span>
                      <h3 className="break-words font-semibold">
                        {draftListing.title[lang]}
                      </h3>
                      <p className="mt-1 break-words text-sm leading-6 text-theme-text-secondary">
                        {draftListing.summary[lang]}
                      </p>
                    </div>
                  </div>
                  <div className="mt-auto flex flex-wrap items-center gap-2 pt-4">
                    <Link
                      to={toolPath + "?preview=1"}
                      className="inline-flex min-h-10 items-center gap-1 rounded-lg px-2.5 text-sm font-medium hover:bg-violet-400/15 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
                    >
                      {t("tool_market.open_preview")}
                      <ArrowRight size={15} aria-hidden="true" />
                    </Link>
                    {isCurrent ? (
                      <Link
                        to={toolPath}
                        className="inline-flex min-h-10 items-center rounded-lg border border-violet-400/30 px-3 text-sm font-medium hover:bg-violet-400/15 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
                      >
                        {t("tool_market.open_published")}
                      </Link>
                    ) : (
                      <button
                        type="button"
                        disabled={!preview || publishingId !== null}
                        onClick={() => void publish(draft)}
                        className="inline-flex min-h-10 items-center gap-2 rounded-lg bg-violet-700 px-3 text-sm font-semibold text-white hover:bg-violet-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-violet-400 disabled:cursor-default disabled:opacity-60"
                      >
                        <Storefront size={16} aria-hidden="true" />
                        {t(
                          publishingId === id
                            ? "tool_market.publishing"
                            : published
                              ? "tool_market.publish_update"
                              : "tool_market.publish"
                        )}
                      </button>
                    )}
                  </div>
                  {feedback?.error ? (
                    <p
                      role="alert"
                      className="mt-2 text-sm text-red-300 light:text-red-700"
                    >
                      {feedback.error}
                    </p>
                  ) : (
                    <span role="status" className="sr-only">
                      {feedback ? t("tool_market.published") : ""}
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </section>
  );
}
