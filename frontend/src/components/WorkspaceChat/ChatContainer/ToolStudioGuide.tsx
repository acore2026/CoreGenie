import {
  ArrowRight,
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
    color: "bg-emerald-400/20 text-emerald-300 light:bg-emerald-100 light:text-emerald-800",
  },
  {
    label: "publish",
    Icon: Storefront,
    color:
      "bg-amber-400/20 text-amber-300 light:bg-amber-100 light:text-amber-800",
  },
] as const;

export default function ToolStudioGuide() {
  const { t } = useTranslation();
  return (
    <aside
      aria-label={t("tool_studio_guide.title")}
      className="mx-auto mt-8 w-full max-w-[920px] shrink-0 px-3 md:mt-16 md:px-6"
    >
      <div className="rounded-xl border border-theme-sidebar-border bg-theme-bg-chat-input px-3 py-3 sm:px-5">
        <ol className="grid grid-cols-3 items-stretch gap-1">
          {steps.map(({ label, Icon, color }, i) => (
            <li
              key={label}
              className="relative flex flex-col items-center justify-center gap-1.5 pr-2 text-center text-sm font-semibold text-theme-text-primary md:flex-row md:gap-2"
            >
              <span
                aria-hidden="true"
                className={`inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ${color}`}
              >
                <Icon size={18} weight="bold" />
              </span>
              <span>{t(`tool_studio_guide.${label}`)}</span>
              {i < steps.length - 1 && (
                <ArrowRight
                  size={14}
                  aria-hidden="true"
                  className="absolute right-0 top-1/2 -translate-y-1/2 text-theme-text-secondary"
                />
              )}
            </li>
          ))}
        </ol>
        <p className="mt-2.5 flex items-baseline justify-center gap-1.5 border-t border-theme-sidebar-border pt-2 text-sm leading-5 text-theme-text-primary">
          <SlidersHorizontal
            size={15}
            aria-hidden="true"
            className="shrink-0 self-start mt-0.5 text-theme-text-secondary"
          />
          <span>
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
          </span>
        </p>
      </div>
    </aside>
  );
}
