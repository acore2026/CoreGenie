import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { api } from "@/utils/api";
import { WORKSPACE_CREATED_EVENT } from "@/components/Sidebar/events";
import type { WorkspaceRecord } from "@coregenie/contracts";
import { MagicWand, ArrowRight } from "@phosphor-icons/react";
import { isMobile } from "react-device-detect";
import { useTranslation } from "react-i18next";
import Sidebar, { SidebarMobileHeader } from "@/components/Sidebar";
import LanguageToggle from "@/components/LanguageToggle";
import paths from "@/utils/paths";
import Market from "./market/Market";
import PlannedToolSketch from "./PlannedToolSketch";
import ToolLogo, { type LocalToolId } from "./ToolLogo";

// Each tool has its own route and catalog entry; the catalog owns no tool state.
const tools: Array<{
  id: LocalToolId;
  path: () => string;
  title: string;
  description: string;
  category: string;
}> = [
  {
    id: "protocol-finder",
    path: paths.protocolFinder,
    title: "local_tools.protocol.title",
    description: "local_tools.protocol.description",
    category: "local_tools.protocol.category",
  },
  {
    id: "tdoc-allocation",
    path: paths.tdocAllocation,
    title: "local_tools.tdoc_alloc.title",
    description: "local_tools.tdoc_alloc.summary",
    category: "local_tools.tdoc_alloc.category",
  },
  {
    id: "proposal-fill",
    path: paths.proposalFill,
    title: "local_tools.title",
    description: "local_tools.tool_summary",
    category: "local_tools.category",
  },
  {
    id: "api-cr-generator",
    path: paths.apiCrGenerator,
    title: "local_tools.api_cr.title",
    description: "local_tools.api_cr.summary",
    category: "local_tools.api_cr.category",
  },
];

const plannedCategories = ["documents", "data", "meetings"] as const;

export default function ToolCatalog() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState("");
  async function openStudio() {
    if (opening) return;
    setOpening(true);
    setError("");
    try {
      const { workspace } = await api.post<{ workspace: WorkspaceRecord }>(
        "/tool-apps/studio"
      );
      window.dispatchEvent(
        new CustomEvent(WORKSPACE_CREATED_EVENT, { detail: { workspace } })
      );
      navigate(paths.workspace.chat(workspace.slug));
    } catch (err) {
      setError(
        err instanceof Error ? err.message : t("local_tools.studio_error")
      );
      setOpening(false);
    }
  }
  return (
    <div className="flex h-[100dvh] w-full overflow-hidden bg-theme-bg-chat text-theme-text-primary">
      {isMobile ? <SidebarMobileHeader /> : <Sidebar />}
      <main className="min-w-0 flex-1 overflow-y-auto px-4 pb-[calc(6rem+env(safe-area-inset-bottom))] pt-24 md:px-8 md:pt-8">
        <div className="mx-auto max-w-5xl">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h1 className="text-2xl font-semibold">{t("local_tools.nav")}</h1>
            <LanguageToggle />
          </div>
          <div className="fixed bottom-[calc(1rem+env(safe-area-inset-bottom))] right-[calc(1rem+env(safe-area-inset-right))] z-10 flex flex-col items-end gap-2 md:bottom-6 md:right-6">
            {error && (
              <p
                role="alert"
                className="max-w-64 rounded-lg border border-theme-sidebar-border bg-theme-bg-chat px-3 py-2 text-sm text-theme-text-primary"
              >
                {error}
              </p>
            )}
            <button
              type="button"
              disabled={opening}
              aria-busy={opening}
              onClick={openStudio}
              className="flex h-16 w-16 flex-col items-center justify-center gap-1 rounded-2xl bg-primary-button text-xs font-semibold leading-tight text-slate-950 hover:brightness-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-button focus-visible:ring-offset-2 disabled:opacity-70"
            >
              <MagicWand size={22} weight="bold" aria-hidden="true" />
              {t(
                opening
                  ? "local_tools.studio_opening"
                  : "local_tools.studio_create"
              )}
            </button>
          </div>
          <p className="mt-2 text-sm leading-6 text-theme-text-secondary">
            {t("local_tools.catalog_description")}
          </p>
          <section className="mt-8" aria-labelledby="standard-tools-title">
            <h2 id="standard-tools-title" className="text-lg font-semibold">
              {t("local_tools.catalog.standards")}
            </h2>
            <ul className="mt-3 grid gap-4 md:grid-cols-2">
              {tools.map(({ id, path, title, description, category }) => (
                <li key={id}>
                  <Link
                    to={path()}
                    className="group flex h-full flex-col rounded-xl border border-theme-sidebar-border border-l-[3px] border-l-cyan-500 p-5 transition-colors hover:bg-theme-sidebar-item-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-button"
                  >
                    <div className="flex items-center gap-3">
                      <ToolLogo tool={id} size="sm" />
                      <div className="min-w-0">
                        <div className="text-xs text-theme-text-secondary">
                          {t(category)}
                        </div>
                        <h3 className="mt-0.5 text-lg font-semibold">
                          {t(title)}
                        </h3>
                      </div>
                    </div>
                    <p className="mt-3 text-sm leading-6 text-theme-text-secondary">
                      {t(description)}
                    </p>
                    <div className="mt-auto flex flex-wrap items-center justify-between gap-2 pt-6">
                      <span className="inline-flex items-center gap-2 text-sm font-medium">
                        {t("local_tools.open_tool")}
                        <ArrowRight size={16} />
                      </span>
                      <span className="text-xs text-theme-text-secondary/70">
                        {t("local_tools.contributor_label", {
                          name: t(`local_tools.contributors.${id}`),
                        })}
                      </span>
                    </div>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
          <Market />
          <section
            className="mt-8 border-t border-theme-sidebar-border pt-6"
            aria-labelledby="planned-tools-title"
          >
            <h2 id="planned-tools-title" className="text-lg font-semibold">
              {t("local_tools.catalog.planned")}
            </h2>
            <ul className="mt-3 grid gap-4 sm:grid-cols-3">
              {plannedCategories.map((title) => (
                <li key={title} className="min-w-0">
                  <PlannedToolSketch tool={title} />
                  <h3 className="mt-3 text-base font-semibold">
                    {t(`local_tools.catalog.${title}`)}
                  </h3>
                  <p className="mt-1 text-sm leading-6 text-theme-text-secondary">
                    {t(`local_tools.catalog.${title}_hint`)}
                  </p>
                </li>
              ))}
            </ul>
          </section>
        </div>
      </main>
    </div>
  );
}
