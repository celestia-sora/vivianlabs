import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { test } from "node:test";
import { chromium, webkit } from "playwright";

const base = new URL(process.env.VIVIAN_TEST_BASE);
assert.equal(base.protocol, "http:");
assert.equal(base.hostname, "127.0.0.1");
const profile = { displayName: "Nav fixture", relationship: "close_friend", onboarded: true };
const payloads = {
  "/api/account": { user: { id: "nav-fixture", email: "fixture@example.test" }, tier: "free", storage: { usedBytes: 0, limitBytes: null }, selectedRequest: null, userProfile: profile, capabilities: { canUseCloudModels: false, canUseCloudScenes: false, canViewSharedModels: false } },
  "/api/user-profile": { userId: "nav-fixture", profile },
  "/api/conversations": { conversations: [], messages: [], hasMore: false, ok: true },
  "/api/voice/preferences": { speechLanguage: "th" },
  "/api/models": { userId: "nav-fixture", tier: "free", cloudAllowed: false, models: [], usage: null, preference: null },
  "/api/scenes": { scenes: [], preferences: { autoScene: false, activeSceneId: null, preset: "day", revision: "fixture" } },
};

for (const target of ["Companion", "Chat"]) test("a delayed mobile route can retarget smoothly to " + target, async () => {
  const engine = process.env.VIVIAN_TEST_ENGINE === "webkit" ? webkit : chromium;
  const browser = await engine.launch({
    headless: true,
    ...(process.env.VIVIAN_TEST_BROWSER ? { executablePath: process.env.VIVIAN_TEST_BROWSER } : engine === webkit || existsSync(engine.executablePath()) ? {} : { channel: "chrome" }),
  });
  const context = await browser.newContext({
    viewport: { width: 384, height: 832 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1, reducedMotion: "no-preference", serviceWorkers: "block",
  });
  let releaseMore, seenMore;
  const more = new Promise((resolve) => { releaseMore = resolve; });
  const moreRequest = new Promise((resolve) => { seenMore = resolve; });
  try {
    await context.route("**/*", async (route) => {
      const request = route.request(), url = new URL(request.url());
      if (url.origin !== base.origin || request.method() !== "GET") return route.abort();
      if (url.pathname === "/more") { seenMore(); await more; }
      if (!url.pathname.startsWith("/api/")) return route.continue();
      return route.fulfill(Object.hasOwn(payloads, url.pathname)
        ? { json: payloads[url.pathname] }
        : { status: 503, json: { error: "Not part of the nav fixture" } });
    });
    await context.addInitScript(() => {
      localStorage.setItem("vivian_auth_token", "nav-fixture-local");
      window.navMotion = [];
      const animate = Element.prototype.animate;
      Element.prototype.animate = function (frames, timing) {
        const animation = animate.call(this, frames, timing);
        if (this.matches(".vs-tab-puck")) window.navMotion.push({ path: location.pathname, animation, puck: this });
        return animation;
      };
    });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(new URL("/chat", base).toString());
    const nav = page.getByRole("navigation", { name: "Main", exact: true });
    await nav.getByRole("link", { name: "Chat" }).waitFor();
    // Slow the spring clock only in this isolated context so an interrupted
    // frame and route handoff can be sampled deterministically on CI.
    await page.evaluate(() => document.documentElement.style.setProperty("--vx-tab-travel", "1800ms"));
    await nav.getByRole("link", { name: "More" }).click({ noWaitAfter: true });
    await page.waitForFunction(() => window.navMotion.length >= 1, undefined, { timeout: 3000 });
    await Promise.race([moreRequest, page.waitForTimeout(2500).then(() => { throw Error("No delayed More request"); })]);
    assert.equal(new URL(page.url()).pathname, "/chat");
    assert.equal(await nav.getByRole("link", { name: "Chat" }).getAttribute("aria-current"), "page");
    const position = await page.evaluate(() => {
      const { animation, puck } = window.navMotion[0];
      animation.pause();
      animation.currentTime = 550;
      const [a, b] = puck.parentElement.querySelectorAll(".vs-tab");
      const centerX = (node) => { const box = node.getBoundingClientRect(); return box.x + box.width / 2; };
      return (centerX(puck) - centerX(a)) / (centerX(b) - centerX(a));
    });
    assert.ok(position > .4 && position < 1.8, String(position));
    await nav.getByRole("link", { name: target }).click({ noWaitAfter: true });
    const second = await page.evaluate(() => {
      const outgoing = window.navMotion.filter(({ path }) => path === "/chat");
      if (outgoing.length < 2) return null;
      const [{ animation: old }, { animation }] = outgoing;
      return {
        cancelled: old.playState === "idle",
        from: animation.effect.getKeyframes()[0].transform,
      };
    });
    assert.ok(second?.cancelled);
    const interruptedFrom = Number(second.from.match(/calc\(\s*([-\d.e]+)\s*\*/)?.[1]);
    assert.ok(Math.abs(interruptedFrom - position) < .055, JSON.stringify({ interruptedFrom, position, second }));
    if (target === "Chat") {
      releaseMore();
      const priorNavigationWon = await page.waitForURL("**/more", { timeout: 1400 })
        .then(() => true, () => false);
      assert.equal(priorNavigationWon, false, "tapping the still-selected origin supersedes the pending route");
      assert.equal(new URL(page.url()).pathname, "/chat");
    } else {
      await page.waitForURL("**/companion");
      releaseMore();
      const resumed = await page.evaluate(() => {
        const destination = window.navMotion.find(({ path }) => path === "/companion");
        return destination ? Number(destination.animation.currentTime) : null;
      });
      // A slow mount may finish the travel offscreen; it must never replay from zero.
      if (resumed !== null) assert.ok(resumed > 8, "destination must continue, not replay");
    }
    await nav.getByRole("link", { name: target }).waitFor();
    assert.equal(await nav.getByRole("link", { name: target }).getAttribute("aria-current"), "page");
    await page.emulateMedia({ reducedMotion: "reduce" });
    await nav.getByRole("link", { name: "More" }).focus();
    const before = await page.evaluate(() => window.navMotion.length);
    await page.keyboard.press("Enter");
    await page.waitForURL("**/more");
    await nav.getByRole("link", { name: "More" }).waitFor();
    assert.equal(await page.evaluate(() => window.navMotion.length), before);
    assert.equal(await nav.getByRole("link", { name: "More" }).getAttribute("aria-current"), "page");
    assert.deepEqual(errors, []);
  } finally {
    releaseMore();
    await context.close();
    await browser.close();
  }
});
