"use client";

import { ChoiceSelect } from "@/app/components/choice-select";
import { APP_LOCALES, APP_LOCALE_NAMES, APP_LOCALE_TAGS } from "@/lib/i18n/locale";
import { useVivianLocale } from "@/lib/i18n/client";
import { AUTH_MESSAGES } from "@/lib/i18n/auth";

const languages = APP_LOCALES.map(value => ({ value, label: APP_LOCALE_NAMES[value], lang: APP_LOCALE_TAGS[value] }));

export default function AuthLanguage() {
  const { locale, setLocale, t } = useVivianLocale(AUTH_MESSAGES);
  return (
    <div className="vs-auth-language">
      <span>{t("App language")}</span>
      <ChoiceSelect label={t("App language")} value={locale} options={languages} onChange={setLocale} />
    </div>
  );
}
