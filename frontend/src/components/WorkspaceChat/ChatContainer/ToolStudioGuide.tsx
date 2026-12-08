import {
  CaretDown,
  ChatCircleDots,
  PlayCircle,
  SlidersHorizontal,
  Storefront,
} from "@phosphor-icons/react";
import { Trans, useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import paths from "@/utils/paths";

const steps = [
  {
    label: "request",
    Icon: ChatCircleDots,
    color:
      "bg-violet-400/20 text-violet-300 light:bg-violet-100 light:text-violet-800",
  },
  {
    label: "preview",
    Icon: PlayCircle,
    color:
      "bg-emerald-400/20 text-emerald-300 light:bg-emerald-100 light:text-emerald-800",
  },
  {
    label: "publish",
    Icon: Storefront,
    color:
      "bg-amber-400/20 text-amber-300 light:bg-amber-100 light:text-amber-800",
  },
] as const;

export default function ToolStudioGuide({
  inSidebar = false,
}: {
  inSidebar?: boolean;
}) {
  const { t } = useTranslation();
  return (
    <aside
      aria-label={t("tool_studio_guide.title")}
      className={
        inSidebar
          ? "shrink-0 px-3 pt-3"
          : "mx-auto mt-8 w-full max-w-[920px] shrink-0 px-3 md:mt-16 md:px-6"
      }
    >
      <details
        open
        className="group rounded-xl border border-theme-sidebar-border bg-theme-bg-chat-input text-theme-text-primary"
      >
        <summary className="flex cursor-pointer list-none items-center justify-between gap-3 rounded-xl px-4 py-2.5 text-sm font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 [&::-webkit-details-marker]:hidden">
          {t("tool_studio_guide.title")}
          <CaretDown
            size={16}
            aria-hidden="true"
            className="-rotate-90 group-open:rotate-0"
          />
        </summary>
        <div
          className={`overflow-y-auto px-4 pb-3 ${inSidebar ? "max-h-[25dvh]" : "max-h-[38dvh]"}`}
        >
          <ol className="divide-y divide-theme-sidebar-border">
            {steps.map(({ label, Icon, color }, index) => (
              <li
                key={label}
                className="flex items-start gap-3 py-2 first:pt-0 last:pb-0"
              >
                <span
                  aria-hidden="true"
                  className={`inline-flex h-7 shrink-0 items-center justify-center gap-1.5 rounded-lg px-2 text-base font-bold tabular-nums ${color}`}
                >
                  {index + 1}
                  <Icon size={16} weight="bold" />
                </span>
                <div className="min-w-0">
                  <strong className="block text-sm font-semibold leading-7">
                    {t(`tool_studio_guide.${label}`)}
                  </strong>
                  <p className="text-sm leading-5 text-stone-300 light:text-stone-700">
                    {t(`tool_studio_guide.${label}_detail`)}
                  </p>
                </div>
              </li>
            ))}
          </ol>
          <div className="mt-3 flex items-start gap-2 border-t border-theme-sidebar-border pt-2 text-sm leading-5">
            <SlidersHorizontal
              size={18}
              aria-hidden="true"
              className="mt-0.5 shrink-0 text-theme-text-secondary"
            />
            <p>
              <strong className="mr-2 font-semibold">
                {t("tool_studio_guide.after_publish")}
              </strong>
              <Trans
                i18nKey="tool_studio_guide.manage"
                components={{
                  tools: (
                    <Link
                      to={paths.tools()}
                      className="rounded-sm font-semibold underline underline-offset-2 focus-visible:outline focus-visible:outline-2"
                    />
                  ),
                }}
              />
            </p>
          </div>
        </div>
      </details>
    </aside>
  );
}
