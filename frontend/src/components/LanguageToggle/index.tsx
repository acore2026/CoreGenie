import { Globe } from "@phosphor-icons/react";
import { useTranslation } from "react-i18next";
import { getUiLanguage, setUiLanguage, type UiLanguage } from "@/i18n";

export default function LanguageToggle({
  variant = "app",
  className = "",
}: {
  variant?: "app" | "public";
  className?: string;
}) {
  const { t } = useTranslation();
  const current: UiLanguage = getUiLanguage();

  const isPublic = variant === "public";
  const containerClass = isPublic
    ? "inline-flex items-center gap-1 rounded-lg border border-black/15 bg-white/75 p-0.5 text-xs text-[var(--public-ink,#18181b)] backdrop-blur-sm"
    : "inline-flex items-center gap-0.5 rounded-lg border border-theme-sidebar-border bg-theme-bg-secondary/60 p-0.5 text-xs text-theme-text-secondary";

  const buttonClass = (active: boolean) =>
    isPublic
      ? `rounded-md px-2 py-1 font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500 ${
          active
            ? "bg-slate-900 text-[#FFFFFF]"
            : "text-slate-600 hover:bg-black/5 hover:text-slate-900"
        }`
      : `rounded-md px-2 py-1 font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-button ${
          active
            ? "bg-theme-sidebar-item-selected text-theme-text-primary shadow-sm"
            : "text-theme-text-secondary hover:bg-theme-sidebar-item-hover hover:text-theme-text-primary"
        }`;

  return (
    <div
      role="group"
      aria-label={t("language_toggle.aria_label")}
      className={`${containerClass} ${className}`.trim()}
    >
      <Globe
        size={14}
        className="ml-1.5 mr-0.5 shrink-0 opacity-70"
        aria-hidden="true"
      />
      <button
        type="button"
        aria-pressed={current === "zh"}
        className={buttonClass(current === "zh")}
        onClick={() => setUiLanguage("zh")}
      >
        {t("language_toggle.zh")}
      </button>
      <button
        type="button"
        aria-pressed={current === "en"}
        className={buttonClass(current === "en")}
        onClick={() => setUiLanguage("en")}
      >
        {t("language_toggle.en")}
      </button>
    </div>
  );
}
