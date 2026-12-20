import { preferredUiLocale } from "../../public/vivian-home/device-locale.mjs";

// UI locale is intentionally independent from the chat and speech setting.
export const APP_LOCALES = ["th", "en", "ja", "ko", "zh"] as const;
export type AppLocale = (typeof APP_LOCALES)[number];
export const DEFAULT_APP_LOCALE: AppLocale = "th";
export const APP_LOCALE_STORAGE_KEY = "vivian-app-locale";

export const APP_LOCALE_NAMES: Readonly<Record<AppLocale, string>> = {
  th: "ไทย", en: "English", ja: "日本語", ko: "한국어", zh: "简体中文",
};
export const APP_LOCALE_TAGS: Readonly<Record<AppLocale, string>> = {
  th: "th", en: "en", ja: "ja", ko: "ko", zh: "zh-Hans",
};

export type LocalizedLabel = Readonly<Record<AppLocale, string>>;
export type MessageRow = readonly [th: string, en: string, ja: string, ko: string, zh: string];
export type MessageMap = Readonly<Record<string, LocalizedLabel | MessageRow>>;
export type LabelVariables = Readonly<Record<string, string | number>>;

export function isAppLocale(value: unknown): value is AppLocale {
  return typeof value === "string" && (APP_LOCALES as readonly string[]).includes(value);
}

export function getDeviceAppLocale(browser: Pick<Navigator, "languages" | "language">): AppLocale {
  return preferredUiLocale([...(browser.languages ?? []), browser.language], APP_LOCALES, DEFAULT_APP_LOCALE);
}

export function getLabel(locale: AppLocale, labels: LocalizedLabel | MessageRow, variables?: LabelVariables): string {
  const text: string = Array.isArray(labels) ? labels[APP_LOCALES.indexOf(locale)] : (labels as LocalizedLabel)[locale];
  if (!variables) return text;
  return text.replace(/\{([a-z][a-z0-9_]*)\}/gi, (match, key) =>
    Object.hasOwn(variables, key) ? String(variables[key]) : match,
  );
}

export function translateMessage(locale: AppLocale, messages: MessageMap | undefined, source: string, variables?: LabelVariables): string {
  const translated = messages && Object.hasOwn(messages, source) ? messages[source] : undefined;
  return translated ? getLabel(locale, translated, variables) : source;
}
