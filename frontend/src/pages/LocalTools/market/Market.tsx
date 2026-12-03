import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { api } from "@/utils/api";
import type { Listing } from "./ToolApp";
export default function Market() {
  const { i18n } = useTranslation();
  const lang = i18n.language.startsWith("en") ? "en" : "zh";
  const [apps, setApps] = useState<Array<{
    id: string;
    listing: Listing;
    publishedAt: string;
  }> | null>(null);
  const [drafts, setDrafts] = useState<
    Array<{ id: string; draftListing: Listing }>
  >([]);
  const [error, setError] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    api
      .get<NonNullable<typeof apps>>("/tool-apps", {
        signal: controller.signal,
      })
      .then(setApps)
      .catch((err) => {
        if (!controller.signal.aborted) setError(err.message);
      });
    api
      .get<typeof drafts>("/tool-apps/mine", { signal: controller.signal })
      .then(setDrafts)
      .catch((err) => {
        if (!controller.signal.aborted) setError(err.message);
      });
    return () => controller.abort();
  }, []);
  return (
    <section className="mt-8" aria-labelledby="market-title">
      <h2 id="market-title" className="text-lg font-semibold">
        {lang === "en" ? "Tool market" : "工具市场"}
      </h2>
      <p className="mt-1 text-sm text-theme-text-secondary">
        {lang === "en"
          ? "To create a tool, select 工具应用构建助手 in a workspace chat."
          : "创建工具时，在工作区对话中选择「工具应用构建助手」。"}
      </p>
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
        <details className="mt-4">
          <summary className="cursor-pointer">
            {lang === "en" ? "My previews" : "我的预览"} ({drafts.length})
          </summary>
          <ul className="mt-2 flex flex-wrap gap-3">
            {drafts.map(({ id, draftListing }) => (
              <li key={id}>
                <Link
                  className="underline"
                  to={"/tools/apps/" + id + "?preview=1"}
                >
                  {draftListing.title[lang]}
                </Link>
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
