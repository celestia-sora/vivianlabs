import assert from "node:assert/strict";
import test from "node:test";
import { APP_LOCALES, APP_LOCALE_TAGS, getDeviceAppLocale, getLabel, isAppLocale, translateMessage } from "../lib/i18n/locale.ts";
import { CHAT_MESSAGES } from "../lib/i18n/chat.ts";
import { SHELL_MESSAGES } from "../lib/i18n/shell.ts";
import { AUTH_MESSAGES } from "../lib/i18n/auth.ts";
import { chatReplyFailure } from "../lib/chat-reply-notice.ts";

test("app locales contain the five named languages, never reply-only Mixed", () => {
  assert.deepEqual(APP_LOCALES, ["th", "en", "ja", "ko", "zh"]);
  assert.equal(isAppLocale("global"), false);
  assert.equal(isAppLocale("Mixed"), false);
  assert.equal(isAppLocale("constructor"), false);
  assert.equal(APP_LOCALE_TAGS.zh, "zh-Hans");
  assert.equal(translateMessage("fr", undefined, "missing"), "missing");
  assert.equal(translateMessage("en", SHELL_MESSAGES, "constructor"), "constructor");
  assert.equal(getLabel("ja", SHELL_MESSAGES["Pin {title}"], { title: "user {x}" }), "「user {x}」をピン留め");
});

test("every shell, chat, and sign-in label is populated with the same interpolation tokens", () => {
  const tokens = (value) => [...value.matchAll(/\{([a-z][a-z0-9_]*)\}/gi)].map((m) => m[1]).sort();
  for (const dictionary of [CHAT_MESSAGES, SHELL_MESSAGES, AUTH_MESSAGES]) {
    for (const [key, row] of Object.entries(dictionary)) {
      assert.equal(row.length, APP_LOCALES.length, key);
      for (const text of row) {
        assert.ok(text.trim(), key);
        assert.deepEqual(tokens(text), tokens(key), key);
      }
    }
  }
});

test("retry wait copy is localized, but never changes retry timing or eligibility", () => {
  const waits = APP_LOCALES.map((locale) =>
    chatReplyFailure({ code: "CHAT_UPSTREAM_BUSY", canRetry: true, retryAfterSeconds: 12 }, 200, null, locale, 4000));
  assert.equal(new Set(waits.map((wait) => wait.text)).size, 5);
  for (const notice of waits) {
    assert.match(notice.text, /12/);
    assert.doesNotMatch(notice.text, /\{seconds\}/);
    assert.equal(notice.retryAt, 16000);
    assert.equal(notice.action, "retry");
  }
});

test("device locale chooses the first supported BCP 47 preference and falls back to Thai", () => {
  assert.equal(getDeviceAppLocale({ languages: ["ja-JP", "en-GB"], language: "ja-JP" }), "ja");
  assert.equal(getDeviceAppLocale({ languages: ["fr-FR", "en-GB", "ja-JP"], language: "fr-FR" }), "en");
  assert.equal(getDeviceAppLocale({ languages: ["zh-Hant-TW"], language: "zh-Hant-TW" }), "zh");
  assert.equal(getDeviceAppLocale({ languages: ["ZH_cn"], language: "zh-CN" }), "zh");
  assert.equal(getDeviceAppLocale({ languages: [], language: "ko-KR" }), "ko");
  assert.equal(getDeviceAppLocale({ languages: ["fr-FR", "de-DE"], language: "fr-FR" }), "th");
});
