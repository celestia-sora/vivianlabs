"use client";

import { APP_LOCALES, APP_LOCALE_NAMES, APP_LOCALE_TAGS, isAppLocale } from "@/lib/i18n/locale";
import { useVivianLocale } from "@/lib/i18n/client";
import { AUTH_MESSAGES } from "@/lib/i18n/auth";

export default function AuthLanguage() {
  const { locale, setLocale, t } = useVivianLocale(AUTH_MESSAGES);
  return (
    <label className="vs-auth-language">
      <span>{t("App language")}</span>
      <select value={locale} onChange={(event) => {
        const next = event.currentTarget.value;
        if (isAppLocale(next)) setLocale(next);
      }}>
        {APP_LOCALES.map((value) => <option key={value} value={value} lang={APP_LOCALE_TAGS[value]}>{APP_LOCALE_NAMES[value]}</option>)}
      </select>
    </label>
  );
}
