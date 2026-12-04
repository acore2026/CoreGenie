import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { isMobile } from "react-device-detect";
import Sidebar, { SidebarMobileHeader } from "@/components/Sidebar";
import LanguageToggle from "@/components/LanguageToggle";
import paths from "@/utils/paths";

export const control =
  "min-h-[40px] max-w-full rounded-md border border-theme-sidebar-border bg-theme-bg-chat px-3 py-2 text-sm hover:bg-theme-sidebar-item-hover focus-visible:ring-2 focus-visible:ring-primary-button disabled:opacity-50";

export const primaryButton =
  "min-h-[40px] max-w-full rounded-md border border-primary-button bg-primary-button px-3 py-2 text-sm font-medium !text-white hover:opacity-90 focus-visible:ring-2 focus-visible:ring-primary-button disabled:opacity-50";

type Heading = {
  icon: ReactNode;
  title: string;
  description: string;
  author?: string | null;
};
export default function ToolPage({
  heading,
  children,
}: {
  heading?: Heading;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  return (
    <div className="flex h-[100dvh] w-full overflow-hidden bg-theme-bg-chat text-theme-text-primary">
      {isMobile ? <SidebarMobileHeader /> : <Sidebar />}
      <main className="min-w-0 flex-1 overflow-y-auto px-4 pb-12 pt-24 md:px-8 md:pt-8">
        <div className="mx-auto max-w-5xl space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Link className={control + " inline-block"} to={paths.tools()}>
              ← {t("local_tools.back_to_tools")}
            </Link>
            <LanguageToggle />
          </div>
          {heading && (
            <header className="flex items-start gap-3.5">
              {heading.icon}
              <div className="min-w-0">
                <h1 className="text-2xl font-semibold">{heading.title}</h1>
                <p className="mt-1 text-sm text-theme-text-secondary">
                  {heading.description}
                </p>
                {heading.author && (
                  <p className="mt-1 text-xs text-theme-text-secondary/70">
                    {t("local_tools.contributor_label", {
                      name: heading.author,
                    })}
                  </p>
                )}
              </div>
            </header>
          )}
          {children}
        </div>
      </main>
    </div>
  );
}
