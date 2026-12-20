import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { test } from "node:test";
import { chromium } from "playwright";

const base = new URL(process.env.VIVIAN_TEST_BASE);
assert.ok((base.protocol === "http:" && base.hostname === "127.0.0.1") ||
  (process.env.VIVIAN_TEST_PROD === "1" && base.origin === "https://vivianlabs.vercel.app"),
  "Use loopback or explicitly opt in to the canonical Vivian production origin.");
const user = { id: "display-cues-fixture", email: "display-cues@example.test" };
const profile = { displayName: "Display QA", relationship: "close_friend", onboarded: true };

test("saved and fresh chat replies and Companion hide voice cues without rewriting data or clipboard formatting", async () => {
  const executablePath = process.env.VIVIAN_TEST_BROWSER;
  const browser = await chromium.launch({ headless: true, ...(executablePath ? { executablePath }
    : existsSync(chromium.executablePath()) ? {} : { channel: "chrome" }) });
  try {
    const ctx = await browser.newContext({ viewport: { width: 384, height: 832 }, isMobile: true, hasTouch: true,
      reducedMotion: "reduce", serviceWorkers: "block" });
    const thread = { id: randomUUID(), title: "Display QA", updatedAt: Date.now(), messages: [] };
    const savedText = "[playful] ข้อความเก่าราคา 15 บาท [slightly flustered] [1] [slight";
    const incompleteId = randomUUID();
    const freshText = "[whispering] ข้อความใหม่ [sighs] ตามนี้\n\n```js\nconst tone = '[playful]';\n```";
    const saved = [
      { id: randomUUID(), from: "me", text: "ชอบแท็ก [playful] และ [slight", timestamp: new Date(Date.now() - 2000).toISOString() },
      { id: incompleteId, from: "vivian", text: "[slight", timestamp: new Date(Date.now() - 1000).toISOString() },
      { id: randomUUID(), from: "vivian", text: savedText, timestamp: new Date().toISOString() },
    ];
    const posts = [];
    await ctx.addInitScript(() => {
      localStorage.setItem("vivian_auth_token", "display-cues-local-fixture");
      Object.defineProperty(navigator, "clipboard", { configurable: true, value: {
        writeText: async (text) => { window.copiedFixtureText = text; },
      } });
    });
    await ctx.route("**/*", async (route) => {
      const req = route.request(), url = new URL(req.url());
      if (url.origin !== base.origin) return route.abort();
      if (!url.pathname.startsWith("/api/")) return req.method() === "GET" ? route.continue() : route.abort();
      if (url.pathname === "/api/chat" && req.method() === "POST") {
        posts.push(req.postDataJSON());
        return route.fulfill({ contentType: "application/x-ndjson", body: JSON.stringify({ event: "reply", status: 200,
          data: { text: freshText, historySaved: true } }) + "\n" });
      }
      if (url.pathname === "/api/conversations") {
        if (req.method() === "PUT") return route.fulfill({ json: { ok: true } });
        if (req.method() !== "GET") return route.abort();
        return route.fulfill({ json: url.searchParams.has("id") ? { messages: saved, nextCursor: null }
          : { conversations: [thread], nextOffset: null } });
      }
      if (req.method() !== "GET") return route.abort();
      const fixtures = {
        "/api/account": { user, tier: "free", storage: { usedBytes: 0, limitBytes: null }, userProfile: profile, capabilities: { canUseCloudModels: false, canUseCloudScenes: false, canViewSharedModels: false } },
        "/api/user-profile": { userId: user.id, profile },
        "/api/voice/preferences": { speechLanguage: "th" },
        "/api/models": { userId: user.id, tier: "free", cloudAllowed: false, models: [], usage: null, preference: null },
        "/api/scenes": { scenes: [], preferences: { autoScene: false, activeSceneId: null, preset: "day", revision: "fixture" } },
      };
      return route.fulfill(Object.hasOwn(fixtures, url.pathname) ? { json: fixtures[url.pathname] }
        : { status: 503, json: { error: "Not a display fixture" } });
    });
    const page = await ctx.newPage();
    await page.goto(new URL("/companion", base).href);
    const bubble = page.locator(".vivian-speech");
    await bubble.getByText("ข้อความเก่าราคา 15 บาท [1]", { exact: true }).waitFor({ timeout: 30_000 });
    assert.doesNotMatch(await bubble.textContent(), /playful|slight/u);

    await page.goto(new URL("/chat", base).href);
    const log = page.getByRole("log");
    await log.getByText("ข้อความเก่าราคา 15 บาท [1]", { exact: true }).waitFor();
    await log.getByText("ชอบแท็ก [playful] และ [slight", { exact: true }).waitFor();
    assert.equal(await log.locator(`[data-chat-message-id="${incompleteId}"]`).count(), 0);
    assert.equal(await log.getByText("ข้อความเก่าราคา 15 บาท [1] [slight", { exact: true }).count(), 0);
    await page.locator(".vs-composer input:not([type=file])").fill("ลองตอบใหม่หน่อย");
    await page.getByRole("button", { name: "ส่งข้อความ", exact: true }).tap();
    const fresh = log.locator(".vs-message-vivian").filter({ hasText: "ข้อความใหม่" });
    await fresh.getByText("ข้อความใหม่ ตามนี้", { exact: true }).waitFor();
    assert.doesNotMatch(await fresh.textContent(), /whispering|\[sighs\]/u);
    await fresh.getByText("const tone = '[playful]';", { exact: true }).waitFor();
    await fresh.locator("button.ai-message-action-agent[aria-label=Copy]").click({ force: true });
    assert.equal(await page.evaluate(() => window.copiedFixtureText),
      "ข้อความใหม่ ตามนี้\n\n```js\nconst tone = '[playful]';\n```");
    assert.deepEqual(posts[0].messages.filter(({ role }) => role === "assistant").map(({ content }) => content), ["[slight", savedText]);
  } finally { await browser.close(); }
});
