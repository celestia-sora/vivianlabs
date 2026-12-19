import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { test } from "node:test";
import { chromium, webkit } from "playwright";

const base = new URL(process.env.VIVIAN_TEST_BASE);
assert.equal(base.protocol, "http:");
assert.equal(base.hostname, "127.0.0.1");
const useWebKit = process.env.VIVIAN_TEST_ENGINE === "webkit";
const fixture = !useWebKit && process.env.VIVIAN_STAGE_FIXTURE ? await import(pathToFileURL(process.env.VIVIAN_STAGE_FIXTURE).href) : null;
const profile = { displayName: "Companion QA", relationship: "close_friend", onboarded: true };
const token = "companion-quick-tools-local";
const api = {
  "/api/account": { user: { id: "quick-tools-fixture", email: "quick-tools@example.test" }, tier: "free", storage: { usedBytes: 0, limitBytes: null }, userProfile: profile, capabilities: { canUseCloudModels: false, canUseCloudScenes: false, canViewSharedModels: false } },
  "/api/user-profile": { userId: "quick-tools-fixture", profile },
  "/api/conversations": { conversations: [], messages: [], hasMore: false, ok: true },
  "/api/voice/preferences": { speechLanguage: "th" },
  "/api/models": { userId: "quick-tools-fixture", tier: "free", cloudAllowed: false, models: [], usage: null, preference: null },
  "/api/scenes": { scenes: [], preferences: { autoScene: false, activeSceneId: null, preset: "day", revision: "fixture" } },
};

test("Companion quick tools open in place on a held touch but not drag or pinch", async () => {
  const executablePath = !useWebKit && process.env.VIVIAN_TEST_BROWSER;
  const engine = useWebKit ? webkit : chromium;
  const browser = await engine.launch({
    headless: true,
    ...(fixture ? { args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] } : {}),
    ...(executablePath ? { executablePath } : !useWebKit && !existsSync(engine.executablePath()) ? { channel: "chrome" } : {}),
  });
  try {
    const ctx = await browser.newContext({
      viewport: { width: 384, height: 700 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1,
      reducedMotion: "reduce", serviceWorkers: "block",
      ...(useWebKit ? {} : { userAgent: "Mozilla/5.0 (Linux; Android 15; SAMSUNG SM-A556E) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/28.0 Chrome/130.0.0.0 Mobile Safari/537.36" }),
    });
    const writes = [];
    await ctx.route("**/*", (route) => {
      const req = route.request(), url = new URL(req.url());
      if (url.origin !== base.origin) return route.abort();
      if (req.method() !== "GET") { writes.push(url.pathname); return route.abort(); }
      if (!url.pathname.startsWith("/api/")) return route.continue();
      return route.fulfill(Object.hasOwn(api, url.pathname) ? { json: api[url.pathname] } : { status: 503, json: { error: "Not a Quick Tools fixture" } });
    });
    await ctx.addInitScript(({ value, dark }) => {
      localStorage.setItem("vivian_auth_token", value);
      if (dark) localStorage.setItem("vivian-theme", "dark");
    }, { value: token, dark: !useWebKit });
    const page = fixture ? await fixture.seedStageFixture(ctx, base, { token }) : await ctx.newPage();
    const browserErrors = [];
    page.on("pageerror", e => browserErrors.push(e.message));
    await page.goto(new URL("/companion", base).href);
    const stage = page.locator("section.companion-stage");
    const canvas = stage.locator("canvas");
    const panel = page.locator("[data-companion-quick-tools]");
    const composer = stage.locator(".composer-pill");
    await canvas.waitFor();
    await composer.waitFor();
    if (fixture) await page.waitForFunction(() => Number(document.querySelector('canvas[data-avatar-mode="3d"]')?.dataset.avatarVertices) > 0, undefined, { timeout: 24000 });
    await canvas.evaluate(el => { el.dataset.qaMount = "original"; });
    const area = await canvas.boundingBox();
    assert.ok(area);
    const pt = { x: Math.round(area.x + area.width / 2), y: Math.round(area.y + area.height * .47), id: 1 };
    if (!useWebKit) {
      const hit = await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.classList.contains("live2d-canvas"), pt);
      assert.equal(hit, true, "Chromium touch fixture actually hits the model surface");
    }
    const session = useWebKit ? null : await ctx.newCDPSession(page);
    const touch = async (type, coords, options = {}) => {
      if (session) return session.send("Input.dispatchTouchEvent", { type, touchPoints: coords });
      return canvas.evaluate((node, { type, coords, pt, cancelPointer }) => {
        const eventType = { touchStart: "touchstart", touchMove: "touchmove", touchEnd: "touchend", touchCancel: "touchcancel" }[type];
        const point = (p) => ({ identifier: p.id, target: node, clientX: p.x, clientY: p.y });
        const contact = new Event(eventType, { bubbles: true, cancelable: true });
        Object.defineProperties(contact, { touches: { value: coords.map(point) }, changedTouches: { value: coords.length ? coords.map(point) : [point(pt)] } });
        const claimed = !node.dispatchEvent(contact);
        if (cancelPointer) node.dispatchEvent(new PointerEvent("pointercancel", { pointerId: 1, pointerType: "touch", isPrimary: true, bubbles: true }));
        return claimed;
      }, { type, coords, pt, cancelPointer: options.cancelPointer });
    };

    // Holding on the visible character should not navigate or select an action
    // when the original contact is released.
    const claimed = await touch("touchStart", [pt], { cancelPointer: useWebKit });
    if (useWebKit) assert.equal(claimed, true, "preview claims touch before iOS callout");
    await panel.waitFor({ timeout: 3800 });
    await touch("touchEnd", []);
    assert.equal(new URL(page.url()).pathname, "/companion");
    assert.equal(await panel.isVisible(), true);
    assert.equal(await canvas.getAttribute("data-qa-mount"), "original");
    const box = await panel.boundingBox();
    const win = page.viewportSize();
    assert.ok(box && box.x >= 0 && box.y >= 0 && box.x + box.width <= win.width + 1 && box.y + box.height <= win.height + 1);
    if (process.env.VIVIAN_TEST_SCREENSHOTS) {
      await page.screenshot({ path: join(process.env.VIVIAN_TEST_SCREENSHOTS, "companion-quick-tools-" + (useWebKit ? "webkit" : "a55") + ".png"), animations: "disabled" });
    }
    if (fixture) {
      const key = "vivian-model-transform:" + fixture.fixtureModelId;
      const zoom = panel.getByRole("button", { name: /ซูมเข้า|zoom in/i });
      await zoom.tap();
      await page.waitForFunction(k => JSON.parse(localStorage.getItem(k) || "{}").scale > 1.02, key);
      assert.equal(new URL(page.url()).pathname, "/companion");
      assert.equal(await canvas.getAttribute("data-qa-mount"), "original");
    }
    await page.keyboard.press("Escape");
    await panel.waitFor({ state: "hidden" });
    if (session) {
      await touch("touchStart", [pt]);
      await touch("touchMove", [{ ...pt, x: pt.x + 47 }]);
      await page.waitForTimeout(620);
      await touch("touchEnd", []);
      assert.equal(await panel.isVisible(), false, "drag is not a hold");
      await touch("touchStart", [pt]);
      await touch("touchStart", [pt, { x: pt.x + 38, y: pt.y + 34, id: 2 }]);
      await page.waitForTimeout(620);
      await touch("touchEnd", []);
      assert.equal(await panel.isVisible(), false, "pinch is not a hold");
      await session.detach();
    }
    await canvas.click({ button: "right", position: { x: 105, y: 125 } });
    await panel.waitFor();
    await page.keyboard.press("Escape");
    await panel.waitFor({ state: "hidden" });
    assert.equal(await composer.isVisible(), true);
    assert.equal(await page.getByRole("navigation", { name: "Main", exact: true }).isVisible(), true);
    const topTrigger = await stage.getByRole("button", { name: "เครื่องมือด่วนของ Vivian", exact: true }).boundingBox();
    const callControls = stage.locator(".companion-top-actions > .companion-call");
    const cameraBox = await callControls.first().boundingBox();
    const callBox = await callControls.last().boundingBox();
    assert.ok(topTrigger && cameraBox && callBox && Math.abs(cameraBox.y - callBox.y) <= 1
      && topTrigger.y >= callBox.y + callBox.height, "extra quick button keeps original mobile call row uncluttered");
    await page.setViewportSize({ width: 384, height: 520 });
    const toggle = stage.getByRole("button", { name: "เครื่องมือด่วนของ Vivian", exact: true });
    await toggle.tap();
    await panel.waitFor();
    const shortBox = await panel.boundingBox();
    assert.ok(shortBox && shortBox.y >= 0 && shortBox.y + shortBox.height <= 521, "short viewport still fits the tools card");
    await panel.getByRole("button", { name: "ปิดเครื่องมือด่วน", exact: true }).tap();
    await panel.waitFor({ state: "hidden" });
    assert.equal(new URL(page.url()).pathname, "/companion");
    assert.deepEqual(writes, []);
    assert.deepEqual(browserErrors, []);
    await ctx.close();
  } finally {
    await browser.close();
  }
});
