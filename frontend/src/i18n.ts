import i18next from "i18next";
import { initReactI18next } from "react-i18next";
import Mandarin from "./locales/zh/common.ts";
import English from "./locales/en/common.ts";

export type UiLanguage = "zh" | "en";

export const UI_LANGUAGE_STORAGE_KEY = "coregenie_ui_language";

export function normalizeUiLanguage(
  value: string | null | undefined
): UiLanguage | null {
  if (!value) return null;
  const cleaned = value.trim().toLowerCase();
  if (cleaned === "en" || cleaned.startsWith("en-")) return "en";
  if (cleaned === "zh" || cleaned.startsWith("zh-")) return "zh";
  return null;
}

function readStoredLanguage(): UiLanguage | null {
  try {
    if (typeof window === "undefined") return null;
    return normalizeUiLanguage(
      window.localStorage.getItem(UI_LANGUAGE_STORAGE_KEY)
    );
  } catch {
    return null;
  }
}

function writeStoredLanguage(lang: UiLanguage) {
  try {
    if (typeof window !== "undefined") {
      window.localStorage.setItem(UI_LANGUAGE_STORAGE_KEY, lang);
    }
  } catch {
    // Ignore storage quota / privacy mode errors.
  }
}

function readQueryLanguage(search: string): UiLanguage | null {
  try {
    const params = new URLSearchParams(search);
    return normalizeUiLanguage(params.get("lang"));
  } catch {
    return null;
  }
}

function syncDocumentLang(lang: UiLanguage) {
  if (typeof document !== "undefined") {
    document.documentElement.lang = lang === "en" ? "en" : "zh-CN";
  }
}

function resolveInitialLanguage(): UiLanguage {
  if (typeof window !== "undefined") {
    const fromQuery = readQueryLanguage(window.location.search);
    if (fromQuery) {
      writeStoredLanguage(fromQuery);
      return fromQuery;
    }
  }
  return readStoredLanguage() ?? "zh";
}

export function getUiLanguage(): UiLanguage {
  return (
    normalizeUiLanguage(i18next.resolvedLanguage || i18next.language) ?? "zh"
  );
}

export function setUiLanguage(
  lang: UiLanguage,
  options: { syncUrl?: boolean } = {}
) {
  writeStoredLanguage(lang);
  syncDocumentLang(lang);
  if (options.syncUrl !== false && typeof window !== "undefined") {
    try {
      const url = new URL(window.location.href);
      if (url.searchParams.has("lang")) {
        url.searchParams.set("lang", lang);
        window.history.replaceState(window.history.state, "", url.toString());
      }
    } catch {
      // Ignore history API restrictions.
    }
  }
  if (i18next.language !== lang) {
    void i18next.changeLanguage(lang);
  }
}

export function applyLanguageFromSearch(search: string) {
  const fromQuery = readQueryLanguage(search);
  if (fromQuery) {
    setUiLanguage(fromQuery, { syncUrl: false });
  }
}

const initialLanguage = resolveInitialLanguage();
syncDocumentLang(initialLanguage);

const resources = {
  zh: {
    common: Mandarin,
  },
  en: {
    common: English,
  },
};

i18next.use(initReactI18next).init({
  lng: initialLanguage,
  fallbackLng: "zh",
  supportedLngs: ["zh", "en"],
  debug: import.meta.env.DEV,
  defaultNS: "common",
  resources,
  lowerCaseLng: true,
  interpolation: {
    escapeValue: false,
  },
});

export default i18next;
