// no-op on ios safari / unsupported browsers
export const hapticPatterns = {
  arm: [40, 30, 40] as const,
  confirm: 35,
  pick: 18,
  tick: 12,
} as const;

let lastHapticAt = Number.NEGATIVE_INFINITY;

export function hapticFeedback(pattern: number | readonly number[] = hapticPatterns.tick): void {
  try {
    if (typeof navigator === "undefined" || typeof navigator.vibrate !== "function") return;
    if (typeof document !== "undefined" && document.visibilityState !== "visible") return;
    if (navigator.userActivation && !navigator.userActivation.hasBeenActive) return;
    const now = performance.now();
    const isHeavy = Array.isArray(pattern);
    if (!isHeavy && now - lastHapticAt < 60) return;
    lastHapticAt = now;
    navigator.vibrate(pattern as number | number[]);
  } catch {}
}
