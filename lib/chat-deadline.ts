// Leave a response/persistence margin below the function and both clients.
export const CHAT_SERVER_DEADLINE_MS = 43_000;
export const CHAT_CLIENT_TIMEOUT_MS = 50_000;


const MAX_CHAT_RETRY_WAIT_MS = 20_000;
const MIN_CHAT_RETRY_BUDGET_MS = 8_000;

// Retry-After uses delay-seconds or an HTTP-date. Unknown values should not trigger a retry.
export function chatRetryAt(header: string | null, now: number): number | undefined {
  const value = header?.trim();
  if (!value) return undefined;
  if (/^\d+$/.test(value)) {
    const at = now + Number(value) * 1000;
    return Number.isSafeInteger(at) ? at : undefined;
  }
  if (!/^[A-Za-z]{3}, \d{2} [A-Za-z]{3} \d{4} \d{2}:\d{2}:\d{2} GMT$/.test(value)) return undefined;
  const at = Date.parse(value);
  return Number.isFinite(at) ? Math.max(now, at) : undefined;
}

export function chatRetryDelayMs(retryAt: number | undefined, deadlineAt: number, now: number): number | null {
  if (retryAt === undefined) return null;
  const delay = Math.max(0, retryAt - now);
  return delay <= MAX_CHAT_RETRY_WAIT_MS && Math.max(now, retryAt) + MIN_CHAT_RETRY_BUDGET_MS <= deadlineAt
    ? delay : null;
}
