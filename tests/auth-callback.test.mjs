import assert from "node:assert/strict";
import { test } from "node:test";
import { authCallbackLoginTarget, parseAuthCallback } from "../lib/auth/callback.ts";

test("fresh Home forwards the Cloudflare callback to the verified login flow, as a fragment only", () => {
  const token = "fixture+%/=";
  const target = authCallbackLoginTarget("#token=" + encodeURIComponent(token));
  const url = new URL(target, "https://example.test");

  assert.equal(url.pathname, "/login");
  assert.equal(url.search, "");
  assert.deepEqual(parseAuthCallback(url.hash), { kind: "token", token });
});

test("the callback handoff remains same-origin and forwards no other fragment fields", () => {
  const target = authCallbackLoginTarget("#token=fixture&returnTo=https://example.org/");
  const url = new URL(target, "https://example.test");
  assert.equal(url.origin, "https://example.test");
  assert.equal(url.hash, "#token=fixture");
});

test("ordinary anchors do not trigger login, and malformed callbacks emit a generic error", () => {
  for (const hash of ["", "#chat", "#token-settings", "#about&token=fixture"]) {
    assert.equal(authCallbackLoginTarget(hash), null);
  }
  for (const hash of ["#token", "#token=", "#token=%", "#token=%20", "#token=%E0%A4%A"]) {
    assert.equal(authCallbackLoginTarget(hash), "/login?error=invalid_callback");
  }
});
