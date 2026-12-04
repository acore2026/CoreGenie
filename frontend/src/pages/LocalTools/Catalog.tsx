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
      <main className="min-w-0 flex-1 overflow-y-auto px-4 pb-12 pt-24 md:px-8 md:pt-8">
        <div className="mx-auto max-w-5xl">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h1 className="text-2xl font-semibold">{t("local_tools.nav")}</h1>
            <LanguageToggle />
          </div>
          <p className="mt-2 text-sm leading-6 text-theme-text-secondary">
            {t("local_tools.catalog_description")}
          </p>
          <button
            type="button"
            onClick={openStudio}
            disabled={opening}
            aria-busy={opening}
            aria-labelledby="studio-title studio-action"
            aria-describedby="studio-description"
            className="group mt-6 grid w-full grid-cols-[auto_minmax(0,1fr)] items-center gap-x-4 gap-y-4 rounded-xl border border-[#504651] bg-[#302c32] p-5 text-left text-theme-text-primary light:border-[#dfd5e0] light:bg-[#f6f2f5] enabled:hover:border-[#c2a1cb] light:enabled:hover:border-[#87658f] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#d9bde0] light:focus-visible:outline-[#694675] disabled:cursor-wait lg:grid-cols-[auto_minmax(0,1fr)_auto] lg:px-7 lg:py-6"
          >
            <span
              className="flex h-12 w-12 items-center justify-center rounded-xl bg-[#493d4d] text-[#e2c7e7] light:bg-[#e9dfea] light:text-[#694675] lg:h-16 lg:w-16"
              aria-hidden="true"
            >
              <MagicWand size={32} weight="duotone" />
            </span>
            <span className="min-w-0">
              <span
                id="studio-title"
                className="block text-xl font-bold leading-tight sm:text-2xl"
              >
                {t("local_tools.studio_create")}
              </span>
              <span
                id="studio-description"
                className="mt-1.5 block text-base leading-6 text-stone-300 light:text-stone-600"
              >
                {t("local_tools.studio_description")}
              </span>
            </span>
            <span
              id="studio-action"
              className="col-span-2 inline-flex min-h-11 items-center justify-center gap-2 rounded-lg bg-[#d9bde0] px-5 text-base font-semibold text-[#38283e] light:bg-[#694675] light:text-stone-50 lg:col-span-1"
            >
              {t(
                opening
                  ? "local_tools.studio_opening"
                  : "local_tools.studio_enter"
              )}
              <ArrowRight size={20} weight="bold" aria-hidden="true" />
            </span>
          </button>
          {error && (
            <p role="alert" className="mt-2 text-sm text-theme-text-primary">
              {error}
            </p>
          )}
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
