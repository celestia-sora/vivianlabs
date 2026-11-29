// no-op on ios safari / unsupported browsers
export const hapticPatterns = {
  arm: [40, 30, 40] as const,
  confirm: 35,
  pick: 18,
  tick: 12,
} as const;

let lastHapticAt = 0;

export function hapticFeedback(pattern: number | readonly number[] = hapticPatterns.tick): void {
  try {
    if (typeof navigator === "undefined" || typeof navigator.vibrate !== "function") return;
    const now = Date.now();
    const isHeavy = Array.isArray(pattern);
    if (!isHeavy && now - lastHapticAt < 60) return;
    lastHapticAt = now;
    navigator.vibrate(pattern as number | number[]);
  } catch {}
}
