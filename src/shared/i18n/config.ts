import type { AppLocale } from "./types";

export const SOURCE_LOCALE: AppLocale = "en";
export const FALLBACK_LOCALE: AppLocale = "en";
export const DEFAULT_ACTIVE_LOCALE: AppLocale = "en";
export const APP_LOCALES: AppLocale[] = [
  "en",
  "be",
  "ar",
  "es",
  "fa",
  "he",
  "id",
  "ja",
  "ko",
  "pl",
  "pt-BR",
  "pt-PT",
  "tr",
  "zh-CN",
  "zh-TW",
];

// Locales that render right-to-left. Used to set the document's `dir`
// attribute so the whole UI mirrors for these languages.
export const RTL_LOCALES: AppLocale[] = ["ar", "fa", "he"];

export type TextDirection = "ltr" | "rtl";

export function getLocaleDirection(locale: AppLocale): TextDirection {
  return RTL_LOCALES.includes(locale) ? "rtl" : "ltr";
}
