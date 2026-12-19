type AuthCallback =
  | { kind: "none" }
  | { kind: "invalid" }
  | { kind: "token"; token: string };

// vivianAuth hands sessions back in the fragment so the token is not
// part of the HTTP request. Ignore unrelated document anchors.
export function parseAuthCallback(hash: string): AuthCallback {
  const match = /^#token(?:=([^&]*))?(?:&|$)/.exec(hash);
  if (!match) return { kind: "none" };

  try {
    const token = decodeURIComponent(match[1] ?? "");
    return token && !/\s/.test(token)
      ? { kind: "token", token }
      : { kind: "invalid" };
  } catch {
    return { kind: "invalid" };
  }
}

export function authCallbackLoginTarget(hash: string): string | null {
  const callback = parseAuthCallback(hash);
  if (callback.kind === "none") return null;
  if (callback.kind === "invalid") return "/login?error=invalid_callback";
  return "/login#token=" + encodeURIComponent(callback.token);
}
