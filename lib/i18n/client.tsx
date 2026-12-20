"use client";

import { useCallback, useEffect, useSyncExternalStore } from "react";
import {
  APP_LOCALE_STORAGE_KEY, APP_LOCALE_TAGS, DEFAULT_APP_LOCALE, getDeviceAppLocale, getLabel, isAppLocale, translateMessage,
  type AppLocale, type LabelVariables, type LocalizedLabel, type MessageMap, type MessageRow,
} from "./locale";

const subscribers = new Set<() => void>();
let memoryLocale: AppLocale | undefined;

function snapshot(): AppLocale {
  if (memoryLocale) return memoryLocale;
  let stored: unknown;
  try { stored = window.localStorage.getItem(APP_LOCALE_STORAGE_KEY); } catch { /* Use browser preference. */ }
  return memoryLocale = isAppLocale(stored) ? stored : getDeviceAppLocale(window.navigator);
}

function onStorage(event: StorageEvent) {
  if (event.key !== APP_LOCALE_STORAGE_KEY && event.key !== null) return;
  memoryLocale = undefined;
  subscribers.forEach((notify) => notify());
}

function subscribe(notify: () => void) {
  if (!subscribers.size) {
    // getSnapshot can run just before an unsubscribed tab receives its first event.
    memoryLocale = undefined;
    window.addEventListener("storage", onStorage);
  }
  subscribers.add(notify);
  return () => {
    subscribers.delete(notify);
    if (!subscribers.size) window.removeEventListener("storage", onStorage);
  };
}

function setLocale(locale: AppLocale): void {
  if (!isAppLocale(locale)) return;
  memoryLocale = locale;
  try { window.localStorage.setItem(APP_LOCALE_STORAGE_KEY, locale); } catch { /* still works for this tab */ }
  subscribers.forEach((notify) => notify());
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
