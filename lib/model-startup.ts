function isAppleMobileBrowser(): boolean {
  if (typeof navigator === "undefined") return false;
  return /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
}

// Read before any new render writes its loading marker. Local and cloud
// selection can both resolve in this mount, but only a prior interruption
// of the matching model should count (once).
export function createModelStartupGuard(
  storage: Pick<Storage, "getItem" | "setItem">,
  options?: { pauseOnFirstCrash?: boolean },
): (selected: string | null) => boolean {
  const interrupted = storage.getItem("vivian-model-loading");
  const retried = storage.getItem("vivian-model-retry");
  // iOS Safari can kill the tab on a second crash; retry once elsewhere.
  const pauseImmediately = options?.pauseOnFirstCrash ?? isAppleMobileBrowser();
  let handled = false;
  return (selected) => {
    if (handled || !selected || interrupted !== selected) return false;
    handled = true;
    if (pauseImmediately || retried === selected) return true;
    storage.setItem("vivian-model-retry", selected);
    return false;
  };
}

export function shouldPauseModelStartup(
  storage: Pick<Storage, "getItem" | "setItem">,
  selected: string | null,
  options?: { pauseOnFirstCrash?: boolean },
): boolean {
  return Boolean(selected) && createModelStartupGuard(storage, options)(selected);
}

export function clearModelLoadState(storage: Pick<Storage, "getItem" | "removeItem">, selected: string, completed = false): void {
  if (storage.getItem("vivian-model-loading") === selected) storage.removeItem("vivian-model-loading");
  if (completed && storage.getItem("vivian-model-retry") === selected) storage.removeItem("vivian-model-retry");
}
