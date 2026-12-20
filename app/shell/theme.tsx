"use client";

import { useEffect, useSyncExternalStore } from "react";
import { Moon } from "lucide-react";
import { useVivianLocale } from "@/lib/i18n/client";
import { SHELL_MESSAGES } from "@/lib/i18n/shell";
import { TahoeSection, TahoeSettingRow, TahoeToggle } from "@/app/components/settings-ui";

const THEME_KEY = "vivian-theme";
const THEME_CHANGE = "vivian:theme-change";
const DARK_QUERY = "(prefers-color-scheme: dark)";
type Theme = "light" | "dark";
let temporaryTheme: Theme | undefined;

function getTheme(): Theme {
  if (temporaryTheme) return temporaryTheme;
  try {
    const preference = window.localStorage.getItem(THEME_KEY);
    if (preference === "dark") return "dark";
    if (preference === "system" && window.matchMedia(DARK_QUERY).matches) return "dark";
  } catch { /* storage unavailable */ }
  return "light";
}

const getServerTheme = (): Theme => "light";

function subscribeTheme(onChange: () => void): () => void {
  const system = window.matchMedia(DARK_QUERY);
  const onStorage = (event: StorageEvent) => {
    if (event.key === THEME_KEY || event.key === null) onChange();
  };
  system.addEventListener("change", onChange);
  window.addEventListener("storage", onStorage);
  window.addEventListener(THEME_CHANGE, onChange);
  return () => {
    system.removeEventListener("change", onChange);
    window.removeEventListener("storage", onStorage);
    window.removeEventListener(THEME_CHANGE, onChange);
  };
}

function setTheme(theme: Theme) {
  // A stored "system" preference is read-only until the person uses the switch.
  try {
    window.localStorage.setItem(THEME_KEY, theme);
    temporaryTheme = undefined;
  } catch {
    temporaryTheme = theme;
  }
  window.dispatchEvent(new Event(THEME_CHANGE));
}

export function VivianThemeSync() {
  const theme = useSyncExternalStore(subscribeTheme, getTheme, getServerTheme);
  useEffect(() => {
    // Read the current browser preference on hydration, not the server fallback.
    document.documentElement.dataset.vivianTheme = getTheme();
  }, [theme]);
  return null;
}

export function VivianThemeSetting() {
  const { t } = useVivianLocale(SHELL_MESSAGES);
  const theme = useSyncExternalStore(subscribeTheme, getTheme, getServerTheme);
  const dark = theme === "dark";
  return (
    <TahoeSection title={t("รูปลักษณ์")}>
      <TahoeSettingRow
        icon={<Moon size={17} strokeWidth={1.85} aria-hidden="true" />}
        title={t("โหมดมืด")}
        description={t("ใช้พื้นหลังโทนเข้มในแอป")}
        descriptionBelow
        control={<TahoeToggle checked={dark} label={t("โหมดมืด")} onChange={() => setTheme(dark ? "light" : "dark")} />}
      />
    </TahoeSection>
  );
}
