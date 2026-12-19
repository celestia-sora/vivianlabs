import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { test } from "node:test";
import { chromium } from "playwright";

const base = new URL(process.env.VIVIAN_TEST_BASE);
assert.equal(base.protocol, "http:");
assert.equal(base.hostname, "127.0.0.1");

test("Vivian haptics follow real controls, not typing, background activity, or chat replies", async () => {
  const executablePath = process.env.VIVIAN_TEST_BROWSER;
  const browser = await chromium.launch({ headless: true, ...(executablePath ? { executablePath }
    : existsSync(chromium.executablePath()) ? {} : { channel: "chrome" }) });
  let releaseReply;
  const replyReady = new Promise((resolve) => { releaseReply = resolve; });
  try {
    const context = await browser.newContext({ viewport: { width: 384, height: 832 }, isMobile: true, hasTouch: true, serviceWorkers: "block", reducedMotion: "reduce",
      userAgent: "Mozilla/5.0 (Linux; Android 15; SAMSUNG SM-A556E) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/28.0 Chrome/130.0.0.0 Mobile Safari/537.36",
    });
    const profile = { displayName: "Haptics fixture", relationship: "close_friend", onboarded: true };
    const api = {
      "/api/account": { user: { id: "haptic-test", email: "haptic@example.test" }, tier: "free", storage: { usedBytes: 0, limitBytes: null }, userProfile: profile, capabilities: { canUseCloudModels: false, canUseCloudScenes: false, canViewSharedModels: false } },
      "/api/user-profile": { userId: "haptic-test", profile },
      "/api/conversations": { conversations: [], messages: [], hasMore: false, ok: true },
      "/api/voice/preferences": { speechLanguage: "en" },
      "/api/models": { userId: "haptic-test", tier: "free", cloudAllowed: false, models: [], usage: null, preference: null },
      "/api/scenes": { scenes: [], preferences: { autoScene: false, activeSceneId: null, preset: "day", revision: "fixture" } },
    };
    await context.route("**/*", async (route) => {
      const req = route.request(), url = new URL(req.url());
      if (url.origin !== base.origin) return route.abort();
      if (!url.pathname.startsWith("/api/")) return req.method() === "GET" ? route.continue() : route.abort();
      if (url.pathname === "/api/chat" && req.method() === "POST") {
        await replyReady;
        return route.fulfill({ json: { text: "Sample haptics reply" } });
      }
      return route.fulfill(Object.hasOwn(api, url.pathname)
        ? { json: api[url.pathname] }
        : { status: 503, json: { error: "Not part of the haptics fixture" } });
    });
    await context.addInitScript(() => {
      localStorage.setItem("vivian_auth_token", "haptic-fixture-local");
      window.hapticPulses = [];
      Object.defineProperty(navigator, "vibrate", { configurable: true, value: (pattern) => {
        window.hapticPulses.push(pattern);
        return true;
      } });
    });
    const page = await context.newPage();
    const nav = page.getByRole("navigation", { name: "Main", exact: true });
    const count = () => page.evaluate(() => window.hapticPulses.length);
    const pulse = async (action) => {
      // Debounce protects against duplicate compatibility events. Let a
      // separate deliberate tap occur outside that short opt-in interval.
      await page.waitForTimeout(75);
      const before = await count();
      await action();
      await page.waitForFunction((n) => window.hapticPulses.length === n + 1, before, { timeout: 3_000 });
    };
    await page.goto(new URL("/chat", base).href);
    const input = page.locator(".vs-composer input:not([type=file]), .vs-composer textarea").last();
    await input.waitFor();
    await pulse(() => nav.getByRole("link", { name: "More", exact: true }).tap());
    await page.waitForURL("**/more");
    const card = page.locator(".vs-cards button").first();
    await pulse(async () => { await card.focus(); await page.keyboard.press("p"); });
    await page.locator(".vs-cards .is-pinned").first().waitFor();
    await pulse(() => page.getByRole("button", { name: "Settings", exact: true }).tap());
    await page.waitForURL((url) => url.pathname === "/setting");

    // Use Android-friendly actual touch on a control; test ignored events
    // with isolated DOM buttons, never the real app's disabled state.
    await page.evaluate(() => {
      const host = document.createElement("div");
      host.id = "haptic-controls";
      host.style.cssText = "position:fixed;top:90px;left:20px;z-index:9999;background:white";
      host.innerHTML = '<button id="muted-control" aria-disabled="true">Disabled</button><button id="script-control">Programmatic</button><button id="active-control">Settings control</button>';
      document.body.append(host);
    });
    await page.waitForTimeout(80);
    const beforeIgnored = await count();
    await page.getByRole("button", { name: "Disabled", exact: true }).tap({ force: true });
    await page.locator("#script-control").evaluate((el) => el.click());
    assert.equal(await count(), beforeIgnored);
    await pulse(async () => { await page.locator("#active-control").focus(); await page.keyboard.press("Enter"); });
    await page.locator("#haptic-controls").evaluate((el) => el.remove());
    await page.goto(new URL("/chat", base).href);
    await input.waitFor();
    await input.fill("Test interaction");
    assert.equal(await count(), 0, "typing does not pulse");
    await pulse(() => page.locator(".vs-composer button[type=submit]").tap());
    releaseReply();
    await page.getByText("Sample haptics reply", { exact: true }).waitFor();
    await page.waitForTimeout(120);
    assert.deepEqual(await page.evaluate(() => window.hapticPulses), [12], "only the send press vibrates");
  } finally {
    releaseReply();
    await browser.close();
  }
});
