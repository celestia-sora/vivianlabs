import assert from "node:assert/strict";
import test from "node:test";
import { chatReplyFailure } from "../lib/chat-reply-notice.ts";

test("retry requires a confirmed provider failure and preserves the wait window", () => {
  const now = 4_000;
  for (const code of ["CHAT_UNAVAILABLE", "CHAT_TIMEOUT", "CHAT_UPSTREAM_BUSY"]) {
    assert.equal(chatReplyFailure({ code, canRetry: true }, 200, null, "th", now).action, "retry");
    assert.equal(chatReplyFailure({ code, canRetry: false }, 200, null, "th", now).action, null);
    assert.equal(chatReplyFailure({ code }, 200, null, "th", now).action, null);
  }
  const upstream = chatReplyFailure({ code: "CHAT_UPSTREAM_BUSY", canRetry: true, retryAfterSeconds: 12 }, 200, null, "th", now);
  assert.equal(upstream.retryAt, 16_000);
  assert.match(upstream.text, /12 วินาที/);
  assert.doesNotMatch(upstream.readyText, /12 วินาที/);
});

test("unknown delivery, system availability, and app rate limits cannot be confused with refunded failures", () => {
  assert.equal(chatReplyFailure(undefined, 502, null, "th", 0).action, "check");
  assert.equal(chatReplyFailure({ code: "QUOTA_EXCEEDED", canRetry: true }, 403, null, "th", 0).action, null);
  assert.equal(chatReplyFailure({ code: "TIER_UNAVAILABLE" }, 503, null, "th", 0).action, null);
  assert.equal(chatReplyFailure({ code: "RATE_LIMITED" }, 200, "5", "th", 0).action, "check");
  assert.equal(chatReplyFailure({ code: "RATE_LIMITED" }, 429, "5", "th", 0).retryAt, 5_000);
});
