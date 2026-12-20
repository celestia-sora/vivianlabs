"use client";

import { useCallback, useEffect, useSyncExternalStore } from "react";
import {
  APP_LOCALE_STORAGE_KEY, APP_LOCALE_TAGS, DEFAULT_APP_LOCALE, getLabel, isAppLocale, translateMessage,
  type AppLocale, type LabelVariables, type LocalizedLabel, type MessageMap, type MessageRow,
} from "./locale";

const changedEvent = "vivian-app-locale-changed";
let memoryLocale: AppLocale | undefined;

function snapshot(): AppLocale {
  if (memoryLocale) return memoryLocale;
  try {
    const stored = window.localStorage.getItem(APP_LOCALE_STORAGE_KEY);
    return isAppLocale(stored) ? stored : DEFAULT_APP_LOCALE;
  } catch { return DEFAULT_APP_LOCALE; }
}

function subscribe(notify: () => void) {
  const onStorage = (event: StorageEvent) => {
    if (event.key === APP_LOCALE_STORAGE_KEY || event.key === null) {
      memoryLocale = undefined;
      notify();
    }
  };
  window.addEventListener(changedEvent, notify);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(changedEvent, notify);
    window.removeEventListener("storage", onStorage);
  };
}

function setLocale(locale: AppLocale): void {
  if (!isAppLocale(locale)) return;
  memoryLocale = locale;
  try { window.localStorage.setItem(APP_LOCALE_STORAGE_KEY, locale); } catch { /* still works for this tab */ }
  window.dispatchEvent(new Event(changedEvent));
}

const serverSnapshot = () => DEFAULT_APP_LOCALE;

export function useVivianLocale(messages?: MessageMap) {
  const locale = useSyncExternalStore(subscribe, snapshot, serverSnapshot);
  const t = useCallback((source: string, variables?: LabelVariables) =>
    translateMessage(locale, messages, source, variables), [locale, messages]);
  const label = useCallback((labels: LocalizedLabel | MessageRow, variables?: LabelVariables) =>
    getLabel(locale, labels, variables), [locale]);
  return { locale, setLocale, t, label };
}

export function VivianLocaleSync() {
  const { locale } = useVivianLocale();
  useEffect(() => {
    document.documentElement.lang = APP_LOCALE_TAGS[locale];
  }, [locale]);
  return null;
}
