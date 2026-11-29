function isAppleMobileBrowser(): boolean {
  if (typeof navigator === "undefined") return false;
  return /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
}

// pause on first crash on ios safari (two crashes trigger an unrecoverable error page); retry once elsewhere
export function shouldPauseModelStartup(
  storage: Pick<Storage, "getItem" | "setItem">,
  selected: string | null,
  options?: { pauseOnFirstCrash?: boolean },
): boolean {
  if (!selected || storage.getItem("vivian-model-loading") !== selected) return false;
  const pauseImmediately = options?.pauseOnFirstCrash ?? isAppleMobileBrowser();
  if (pauseImmediately || storage.getItem("vivian-model-retry") === selected) return true;
  storage.setItem("vivian-model-retry", selected);
  return false;
}

export function clearModelLoadState(storage: Pick<Storage, "getItem" | "removeItem">, selected: string, completed = false): void {
  if (storage.getItem("vivian-model-loading") === selected) storage.removeItem("vivian-model-loading");
  if (completed && storage.getItem("vivian-model-retry") === selected) storage.removeItem("vivian-model-retry");
}
