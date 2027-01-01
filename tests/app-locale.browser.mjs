import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { test } from "node:test";
import { chromium, webkit } from "playwright";

const base = new URL(process.env.VIVIAN_TEST_BASE);
assert.ok((base.protocol === "http:" && base.hostname === "127.0.0.1") ||
  (process.env.VIVIAN_TEST_PROD === "1" && base.origin === "https://vivianlabs.vercel.app"),
"Use loopback or explicitly opt in to the canonical Vivian production origin.");
assert.equal(base.href, base.origin + "/");

const useWebKit = process.env.VIVIAN_TEST_ENGINE === "webkit";
const settingsPath = "/setting?section=personality";
const localeKey = "vivian-app-locale";
const replyKey = "vivian-speech-language";
const lockedReply = "en";
const locales = [
  { code: "en", lang: "en", native: "English", setting: "App language", general: "General", main: "Main",
    tabs: ["Chat", "Companion", "More"], composer: "Message Vivian" },
  { code: "ja", lang: "ja", native: "日本語", setting: "アプリの言語", general: "一般", main: "メイン",
    tabs: ["チャット", "相棒", "その他"], composer: "Vivian にメッセージ" },
  { code: "ko", lang: "ko", native: "한국어", setting: "앱 언어", general: "일반", main: "메인",
    tabs: ["채팅", "메이트", "더 보기"], composer: "Vivian에게 메시지 보내기" },
  { code: "th", lang: "th", native: "ไทย", setting: "ภาษาแอป", general: "ทั่วไป", main: "หลัก",
    tabs: ["แชต", "คู่หู", "เพิ่มเติม"], composer: "คุยกับ Vivian" },
  { code: "zh", lang: "zh-Hans", native: "简体中文", setting: "应用语言", general: "通用", main: "主导航",
    tabs: ["聊天", "伙伴", "更多"], composer: "给 Vivian 发消息" },
];
const thai = locales.find(({ code }) => code === "th");
const user = { id: "app-locale-fixture", email: "app-locale@example.test" };
const profile = { displayName: "Locale QA", relationship: "close_friend", onboarded: true };
const historyText = "รูปแมว neko 猫 🐾";
const outgoingText = "วันนี้ chat しよう！";
const replyText = "The message is still in English.";
const nextInput = "こんにちは Vivian วันนี้เป็นไง?";
const mixedReply = "こんにちは! วันนี้ chill มาก.";
const conversation = { id: randomUUID(), title: "Locale QA", updatedAt: Date.now(), messages: [] };
const saved = [{ id: randomUUID(), from: "me", text: historyText, timestamp: new Date().toISOString() }];
const responseFixtures = {
  "/api/account": { user, tier: "free", storage: { usedBytes: 0, limitBytes: null }, userProfile: profile,
    capabilities: { canUseCloudModels: false, canUseCloudScenes: false, canViewSharedModels: false } },
  "/api/user-profile": { userId: user.id, profile },
  "/api/models": { userId: user.id, models: [], tier: "free", cloudAllowed: false, usage: null, preference: null },
  "/api/scenes": { scenes: [], preferences: { preset: "day", autoScene: false, activeSceneId: null, revision: "fixture" } },
};

async function waitForLanguage(page, language) {
  await page.waitForFunction(({ lang, main }) => document.documentElement.lang === lang &&
    document.querySelector("nav.vs-tabs")?.getAttribute("aria-label") === main, language);
}

async function checkSettings(page, language) {
  await waitForLanguage(page, language);
  const control = page.locator("[data-app-language]");
  const trigger = control.getByRole("combobox", { name: language.setting, exact: true });
  await trigger.waitFor({ state: "visible" });
  assert.equal(await trigger.getAttribute("aria-haspopup"), "dialog");
  assert.match(await trigger.innerText(), new RegExp(language.native, "u"));
  const panel = page.locator(".floating-overlay.is-visible .menu-window");
  await panel.getByText(language.general, { exact: true }).first().waitFor({ state: "visible" });
  return { trigger, listbox: page.locator("[data-app-language-options]").and(page.getByRole("listbox")) };
}

async function checkTabs(page, language, active) {
  const nav = page.getByRole("navigation", { name: language.main, exact: true });
  for (const [idx, name] of language.tabs.entries()) {
    const tab = nav.getByRole("link", { name, exact: true });
    await tab.waitFor();
    const label = tab.locator(".vs-tab-label");
    assert.equal((await label.textContent()).trim(), name, "tab text also changes");
    assert.equal(await label.isVisible(), useWebKit, "tablet shows labels; the phone rail remains icon-only");
    assert.equal(await tab.getAttribute("aria-current"), idx === active ? "page" : null);
  }
  return nav;
}

test("Five UI languages persist across Settings and Chat independently of the reply language", { timeout: 140_000 }, async () => {
  const executablePath = process.env.VIVIAN_TEST_BROWSER;
  const browser = useWebKit ? await webkit.launch() : await chromium.launch({
    headless: true, ...(executablePath ? { executablePath } : existsSync(chromium.executablePath()) ? {} : { channel: "chrome" }),
  });
  try {
    const context = await browser.newContext({
      viewport: useWebKit ? { width: 820, height: 1180 } : { width: 384, height: 832 },
      isMobile: true, hasTouch: true, locale: "th-TH", serviceWorkers: "block", reducedMotion: "reduce",
    });
    const posts = [], replyWrites = [], jsErrors = [];
    let replyMode = lockedReply, allowReplyWrite = false;
    await context.addInitScript(({ replyKey, lockedReply }) => {
      localStorage.setItem("vivian_auth_token", "app-locale-test-only");
      if (!localStorage.getItem(replyKey)) localStorage.setItem(replyKey, lockedReply);
    }, { replyKey, lockedReply });
    await context.routeWebSocket("**/*", (socket) => socket.close());
    await context.route("**/*", (route) => {
      const request = route.request(), url = new URL(request.url()), method = request.method();
      if (url.origin !== base.origin) return route.abort();
      if (url.pathname !== "/api" && !url.pathname.startsWith("/api/")) return method === "GET" ? route.continue() : route.abort();
      // No API request, including unknown routes and mutations, reaches the server.
      if (url.pathname === "/api/voice/preferences") {
        if (method === "GET") return route.fulfill({ json: { speechLanguage: replyMode } });
        const data = request.postDataJSON();
        replyWrites.push({ method, data });
        if (allowReplyWrite && method === "PATCH" && data?.speechLanguage === "global") {
          replyMode = "global";
          return route.fulfill({ json: { speechLanguage: replyMode } });
        }
        return route.fulfill({ status: 409, json: { error: "Unexpected reply preference change" } });
      }
      if (url.pathname === "/api/chat" && method === "POST") {
        const body = request.postDataJSON();
        posts.push(body);
        return route.fulfill({ json: { text: body.language === "global" ? mixedReply : replyText, historySaved: true } });
      }
      if (url.pathname === "/api/conversations") {
        if (method === "PUT") return route.fulfill({ json: { ok: true } });
        if (method !== "GET") return route.abort();
        return route.fulfill({ json: url.searchParams.has("id") ? { messages: saved, nextCursor: null }
          : { conversations: [conversation], nextOffset: null } });
      }
      if (method !== "GET") return route.abort();
      return route.fulfill(Object.hasOwn(responseFixtures, url.pathname)
        ? { json: responseFixtures[url.pathname] }
        : { status: 503, json: { error: "Outside language fixture" } });
    });

    const page = await context.newPage();
    page.setDefaultTimeout(10_000);
    page.setDefaultNavigationTimeout(35_000);
    page.on("pageerror", (error) => jsErrors.push(error.message));
    const openSettings = () => page.goto(new URL(settingsPath, base).href, { waitUntil: "domcontentloaded" });
    await openSettings();
    let current = thai;
    let { trigger, listbox } = await checkSettings(page, current);

    // Preserve keyboard dismissal and focus for the existing Settings select.
    await trigger.press("ArrowDown");
    await listbox.waitFor();
    assert.equal(await page.locator("[data-app-language] button").getAttribute("aria-controls"), await listbox.locator("xpath=ancestor::*[@role='dialog']").getAttribute("id"));
    await page.keyboard.press("Escape");
    await listbox.waitFor({ state: "hidden" });
    assert.equal(await trigger.getAttribute("aria-expanded"), "false");
    assert.equal(await trigger.evaluate((element) => document.activeElement === element), true);

    for (const next of locales) {
      ({ trigger, listbox } = await checkSettings(page, current));
      const replyPicker = page.locator("[data-reply-language]").getByRole("combobox");
      assert.equal(await replyPicker.count(), 1, "General includes the separate reply-language dropdown");
      await trigger.tap();
      const options = listbox.getByRole("option");
      await options.first().waitFor();
      assert.deepEqual((await options.allInnerTexts()).map((name) => name.trim()).sort(),
        locales.map(({ native }) => native).sort(), "exactly the five native language names; Mixed is a reply mode only");
      assert.equal(await listbox.getByRole("option", { name: current.native, exact: true }).getAttribute("aria-selected"), "true");
      await listbox.getByRole("option", { name: next.native, exact: true }).tap();
      current = next;
      await checkSettings(page, current);
      assert.deepEqual(await page.evaluate((keys) => keys.map((key) => localStorage.getItem(key)), [localeKey, replyKey]),
        [current.code, lockedReply]);

      const nav = await checkTabs(page, current, 2);
      await nav.getByRole("link", { name: current.tabs[0], exact: true }).tap();
      await page.waitForURL((url) => url.pathname === "/chat", { waitUntil: "domcontentloaded" });
      await waitForLanguage(page, current);
      await checkTabs(page, current, 0);
      const field = page.getByPlaceholder(current.composer, { exact: true });
      await field.waitFor({ state: "visible" });
      await page.getByRole("log").getByText(historyText, { exact: true }).waitFor();
      if (current.code !== "zh") await openSettings();
    }

    await page.reload({ waitUntil: "domcontentloaded" });
    await waitForLanguage(page, current);
    const field = page.getByPlaceholder(current.composer, { exact: true });
    await page.getByRole("log").getByText(historyText, { exact: true }).waitFor();
    await field.fill(outgoingText);
    await field.press("Enter");
    await page.getByRole("log").getByText(replyText, { exact: true }).waitFor();
    await page.getByRole("log").getByText(outgoingText, { exact: true }).waitFor();
    assert.equal(posts.length, 1, "chat submitted once");
    assert.equal(posts[0].language, lockedReply, "Chinese UI must not change the English reply lock");
    assert.deepEqual(posts[0].messages.filter(({ role }) => role === "user").map(({ content }) => content),
      [historyText, outgoingText], "UI language changes neither stored content nor the sent draft");
    assert.deepEqual(replyWrites, [], "app locale never writes the separate reply preference endpoint");

    // The converse also holds: choosing Mixed alters the reply preference,
    // not the current app locale, and the composer sends ordinary mixed text.
    await page.goto(new URL("/setting?panel=voice", base).href, { waitUntil: "domcontentloaded" });
    const replyPicker = page.locator("[data-reply-language]").getByRole("combobox", { name: "回复语言", exact: true });
    await replyPicker.tap();
    const replyList = page.locator("[data-reply-language-options]").and(page.getByRole("listbox"));
    await replyList.waitFor();
    assert.equal(await page.locator("[data-reply-language] button").getAttribute("aria-controls"), await replyList.locator("xpath=ancestor::*[@role='dialog']").getAttribute("id"));
    const choices = replyList.getByRole("option");
    await choices.first().waitFor();
    assert.deepEqual((await choices.evaluateAll((buttons) => buttons.map((b) => b.dataset.replyLanguageOption))).sort(),
      ["en", "global", "ja", "ko", "th", "zh"]);
    assert.equal(await choices.and(page.locator('[data-reply-language-option="en"]')).getAttribute("aria-selected"), "true");
    allowReplyWrite = true;
    const wrote = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/voice/preferences"
      && response.request().method() === "PATCH");
    await replyList.getByRole("option", { name: "Mixed", exact: true }).and(page.locator('[data-reply-language-option="global"]')).tap();
    assert.equal((await wrote).ok(), true);
    assert.deepEqual(replyWrites, [{ method: "PATCH", data: { speechLanguage: "global" } }]);
    assert.deepEqual(await page.evaluate((keys) => keys.map((key) => localStorage.getItem(key)), [localeKey, replyKey]),
      [current.code, "global"]);

    await page.goto(new URL("/chat", base).href, { waitUntil: "domcontentloaded" });
    await waitForLanguage(page, current);
    await field.fill(nextInput);
    await field.press("Enter");
    await page.getByRole("log").getByText(mixedReply, { exact: true }).waitFor();
    assert.equal(posts.length, 2);
    assert.equal(posts[1].language, "global");
    assert.equal(posts[1].messages.at(-1).content, nextInput);
    assert.deepEqual(jsErrors, []);
  } finally { await browser.close(); }
});

test("fresh device defaults agree across the landing and app, without saving or changing reply mode", { timeout: 90_000 }, async () => {
  const executablePath = process.env.VIVIAN_TEST_BROWSER;
  const browser = useWebKit ? await webkit.launch() : await chromium.launch({
    headless: true, ...(executablePath ? { executablePath } : existsSync(chromium.executablePath()) ? {} : { channel: "chrome" }),
  });
  try {
    const cases = [
      { device: ["ja-JP"], expected: "ja" },
      { device: ["en-GB", "ja-JP"], expected: "en" },
      { device: ["es-MX", "zh-Hant-TW", "en-GB"], expected: "zh" },
      { device: ["zh-CN"], expected: "zh" },
      { device: ["fr-FR", "de-DE"], expected: "th" },
    ];
    for (const { device, expected } of cases) {
      const context = await browser.newContext({ viewport: { width: 384, height: 832 }, serviceWorkers: "block" });
      try {
        await context.addInitScript(({ device, replyKey }) => {
          Object.defineProperties(navigator, {
            languages: { configurable: true, get: () => device },
            language: { configurable: true, get: () => device[0] },
          });
          localStorage.setItem("vivian_auth_token", "app-locale-device-fixture");
          if (!localStorage.getItem(replyKey)) localStorage.setItem(replyKey, "global");
        }, { device, replyKey });
        let replyWrites = 0;
        await context.route("**/*", (route) => {
          const request = route.request(), url = new URL(request.url()), method = request.method();
          if (url.origin !== base.origin) return route.abort();
          if (!url.pathname.startsWith("/api/")) return method === "GET" ? route.continue() : route.abort();
          if (url.pathname === "/api/voice/preferences") {
            if (method === "GET") return route.fulfill({ json: { speechLanguage: "global" } });
            ++replyWrites;
            return route.abort();
          }
          if (url.pathname === "/api/conversations" && method === "GET") {
            return route.fulfill({ json: { conversations: [], messages: [], nextCursor: null } });
          }
          if (method === "GET" && Object.hasOwn(responseFixtures, url.pathname)) {
            return route.fulfill({ json: responseFixtures[url.pathname] });
          }
          return route.abort();
        });
        const landing = await context.newPage(), app = await context.newPage();
        await Promise.all([landing.goto(new URL("/home", base).href), app.goto(new URL(settingsPath, base).href)]);
        const label = locales.find(({ code }) => code === expected);
        const picker = landing.locator("#landing-language");
        await picker.waitFor({ state: "visible" });
        await checkSettings(app, label);
        assert.equal(await landing.locator("html").getAttribute("lang"), label.lang, device.join(", "));
        assert.equal(await landing.locator("#landing-language-drawer [aria-pressed=true]").getAttribute("data-locale"), expected);
        assert.deepEqual(await landing.evaluate(([localeKey, replyKey]) => [
          localStorage.getItem(localeKey), localStorage.getItem(replyKey)
        ], [localeKey, replyKey]), [null, "global"], "detecting a locale must not save it or touch reply mode");
        assert.equal(await landing.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
        if (expected === "ja") {
          await picker.click();
          await landing.locator('[data-locale="en"]').click();
          const en = locales.find(({ code }) => code === "en");
          const ko = locales.find(({ code }) => code === "ko");
          const { trigger, listbox } = await checkSettings(app, en);
          await trigger.click();
          await listbox.getByRole("option", { name: "한국어", exact: true }).click();
          await checkSettings(app, ko);
          await landing.waitForFunction(() => document.documentElement.lang === "ko");
          await landing.reload();
          assert.equal(await landing.locator("#landing-language-drawer [aria-pressed=true]").getAttribute("data-locale"), "ko", "an explicit setting survives navigation");
          await app.reload();
          await checkSettings(app, ko);
          await app.evaluate((key) => localStorage.removeItem(key), localeKey);
          await landing.waitForFunction(() => document.documentElement.lang === "ja");
          await app.reload();
          await checkSettings(app, label);
          assert.equal(await landing.evaluate((key) => localStorage.getItem(key), replyKey), "global");
        }
        assert.equal(replyWrites, 0);
      } finally { await context.close(); }
    }
  } finally { await browser.close(); }
});
