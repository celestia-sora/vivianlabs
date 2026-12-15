"use client";

export const TOKEN_KEY = "vivian_auth_token";

// Dev-only preview switch: NEXT_PUBLIC_DEV_BYPASS_LOGIN=true opens the app without
// vivianAuth. The server mirror is DEV_BYPASS_LOGIN=true (lib/auth/server.ts).
export const DEV_BYPASS_TOKEN = "dev-bypass";
export const DEV_BYPASS_LOGIN = process.env.NEXT_PUBLIC_DEV_BYPASS_LOGIN === "true";

export function isDevBypassLogin(): boolean {
  return DEV_BYPASS_LOGIN;
}

const FEATURE_OR_QUOTA_403_CODES = new Set([
  "TIER_REQUIRED",
  "QUOTA_EXCEEDED",
  "STORAGE_QUOTA_EXCEEDED",
  "ADMIN_REQUIRED",
]);

export function getAuthToken(): string | null {
  if (typeof window === "undefined") return DEV_BYPASS_LOGIN ? DEV_BYPASS_TOKEN : null;
  try {
    return window.localStorage.getItem(TOKEN_KEY) ?? (DEV_BYPASS_LOGIN ? DEV_BYPASS_TOKEN : null);
  } catch {
    return DEV_BYPASS_LOGIN ? DEV_BYPASS_TOKEN : null;
  }
}

export function setAuthToken(token: string): boolean {
  if (typeof window === "undefined") return false;
  try {
    window.localStorage.setItem(TOKEN_KEY, token);
    return window.localStorage.getItem(TOKEN_KEY) === token;
  } catch {
    return false;
  }
}

export function clearAuthToken(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(TOKEN_KEY);
  } catch {}
}

let authRedirectInFlight = false;

function redirectWithinApp(targetPath: string): void {
  if (typeof window === "undefined" || authRedirectInFlight) return;
  const targetPathname = targetPath.split("?")[0];
  if (window.location.pathname === targetPathname) return;
  authRedirectInFlight = true;
  window.location.replace(targetPath);
}

export async function authFetch(path: string, options?: RequestInit): Promise<Response> {
  const token = getAuthToken();
  const headers = new Headers(options?.headers);
  if (token) headers.set("Authorization", `Bearer ${token}`);
  const response = await fetch(path, { ...options, headers });
  if (response.status === 401) {
    let code: string | null = null;
    try {
      const payload = (await response.clone().json()) as { code?: unknown } | null;
      if (payload && typeof payload.code === "string") {
        code = payload.code;
      }
    } catch {
      // non-json 401 counts as session expired
    }
    if (code && code !== "AUTH_REQUIRED") {
      return response;
    }
    if (DEV_BYPASS_LOGIN) return response;
    clearAuthToken();
    redirectWithinApp("/login?error=session_expired");
    return response;
  }
  if (response.status === 403) {
    let code: string | null = null;
    try {
      const payload = (await response.clone().json()) as { code?: unknown } | null;
      if (payload && typeof payload.code === "string") {
        code = payload.code;
      }
    } catch {
      // non-json 403 counts as auth denial
    }
    if (code && FEATURE_OR_QUOTA_403_CODES.has(code)) {
      return response;
    }
    if (DEV_BYPASS_LOGIN) return response;
    clearAuthToken();
    redirectWithinApp("/access-denied");
  }
  return response;
}
