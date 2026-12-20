import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";

const base = new URL(process.env.VIVIAN_TEST_BASE);
assert.equal(base.protocol, "http:");
assert.equal(base.hostname, "127.0.0.1");
const profile = { displayName: "Layout fixture", relationship: "close_friend", onboarded: true };
const avatar = { id: "adaptive-fixture-model", byteSize: 128, manifests: [{ path: "test.model3.json", name: "Layout fixture" }] };
const variants = [
  {
    name: "phone", viewport: { width: 384, height: 832 }, isMobile: true, hasTouch: true,
    userAgent: "Mozilla/5.0 (Linux; Android 15; SAMSUNG SM-A556E) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/28.0 Chrome/130.0.0.0 Mobile Safari/537.36",
  },
  { name: "tablet", viewport: { width: 820, height: 1180 }, isMobile: true, hasTouch: true },
  { name: "tablet-landscape", viewport: { width: 1366, height: 1024 }, isMobile: true, hasTouch: true },
  { name: "desktop", viewport: { width: 1440, height: 900 }, isMobile: false, hasTouch: false },
];

test("Vivian has distinct phone, large-tablet and desktop layouts without duplicating controls", async () => {
  const executablePath = process.env.VIVIAN_TEST_BROWSER;
  const browser = await chromium.launch({
    headless: true,
    ...(executablePath ? { executablePath } : existsSync(chromium.executablePath()) ? {} : { channel: "chrome" }),
  });
  try {
    for (const { name, ...options } of variants) {
      const context = await browser.newContext({ ...options, deviceScaleFactor: 1, reducedMotion: name === "tablet" ? "no-preference" : "reduce", serviceWorkers: "block" });
      try {
        let scenePrefs = { autoScene: false, activeSceneId: null, preset: "day", revision: "fixture" };
        await context.route("**/*", async (route) => {
          const url = new URL(route.request().url());
          if (url.origin !== base.origin) return route.abort();
          if (!url.pathname.startsWith("/api/")) return route.continue();
          if (url.pathname === "/api/scenes") return route.fulfill({ json: { scenes: [], preferences: scenePrefs } });
          if (url.pathname === "/api/scenes/preferences" && route.request().method() === "PATCH") {
            scenePrefs = { ...scenePrefs, ...route.request().postDataJSON(), revision: "fixture-updated" };
            return route.fulfill({ json: { preferences: scenePrefs } });
          }
          const payloads = {
            "/api/account": { user: { id: "layout-test", email: "layout@example.test" }, tier: "free", storage: { usedBytes: 0, limitBytes: null }, selectedRequest: null, userProfile: profile, capabilities: { canUseCloudModels: false, canUseCloudScenes: false, canViewSharedModels: false } },
            "/api/user-profile": { userId: "layout-test", profile },
            "/api/conversations": { conversations: [], messages: [], hasMore: false, ok: true },
            "/api/voice/preferences": { speechLanguage: "th" },
            "/api/models": {
              userId: "layout-test", tier: "selected", cloudAllowed: true, models: [avatar], usage: null,
              preference: { modelId: avatar.id + ":test.model3.json", revision: "layout-fixture", lastSelectedAt: new Date().toISOString() },
            },
          };
          return route.fulfill(Object.hasOwn(payloads, url.pathname)
            ? { json: payloads[url.pathname] }
            : { status: 503, json: { error: "Not part of the layout fixture" } });
        });
        await context.addInitScript(() => {
          localStorage.setItem("vivian_auth_token", "layout-test-local");
          window.vivianPuckFrames = [];
          const animate = Element.prototype.animate;
          Element.prototype.animate = function (frames, timing) {
            if (this.classList.contains("vs-tab-puck")) window.vivianPuckFrames.push({ frames, vertical: getComputedStyle(this.parentElement).flexDirection === "column" });
            return animate.call(this, frames, timing);
          };
        });
        const page = await context.newPage();
        const errors = [];
        page.on("pageerror", (error) => errors.push(error.stack || error.message));
        await page.goto(new URL("/chat", base).toString());
        const main = page.locator("main.vs-page");
        const desktop = name === "desktop";
        const rail = page.locator("nav.vs-tabs");
        const sidebar = page.getByRole("complementary").and(page.locator("#vivian-navigation"));
        const nav = desktop ? sidebar : rail;
        await nav.waitFor();
        const bounds = await nav.boundingBox();
        assert.ok(bounds);
        if (desktop) {
          assert.ok(bounds.width >= 230 && bounds.height > 800, JSON.stringify(await nav.evaluate((node) => [node, node.parentElement, node.closest("main")].map((el) => ({ cls: el.className, rect: el.getBoundingClientRect().toJSON(), side: getComputedStyle(el).getPropertyValue("--vivian-side"), position: getComputedStyle(el).position, transform: getComputedStyle(el).transform })))));
          assert.equal(await rail.isVisible(), false);
          assert.equal(await sidebar.getByRole("heading", { level: 2 }).isVisible(), true);
          assert.equal(await page.getByRole("dialog").and(page.locator("#vivian-navigation")).isVisible(), false);
        } else if (name === "phone") {
          assert.ok(bounds.y > 700 && bounds.width >= 380);
        } else {
          assert.ok(bounds.x <= 1 && bounds.y <= 1 && bounds.width < 100 && bounds.height >= options.viewport.height - 2);
        }
        assert.equal(await main.locator(".vs-composer form").count(), 1);
        assert.equal(await page.locator('a[href="/home"],a[href="/home/"]').count(), 0);
        if (!desktop) {
          await page.getByRole("button").and(page.locator('[aria-controls="vivian-navigation"]')).click();
          const menu = page.getByRole("dialog").and(page.locator("#vivian-navigation"));
          await menu.waitFor();
          await page.keyboard.press("Escape");
          await menu.waitFor({ state: "hidden" });
        }
        await (desktop ? nav.getByRole("button", { name: "เพิ่มเติม", exact: true }) : nav.locator('a[href="/more"]')).click();
        await page.waitForURL("**/more");
        const cards = page.locator(".vs-cards");
        await cards.locator(".vs-card").first().waitFor();
        const columns = await cards.evaluate((node) => getComputedStyle(node).gridTemplateColumns.split(" ").length);
        assert.equal(columns, desktop ? 4 : name === "phone" ? 2 : 3, name);
        if (desktop) assert.equal(await page.getByRole("button").filter({ has: page.locator("svg.lucide-settings") }).count(), 1);
        if (name === "tablet") {
          const frames = await page.evaluate(() => window.vivianPuckFrames);
          assert.ok(frames.some(({ frames: travel, vertical }) => vertical && travel[0].transform !== travel.at(-1).transform),
            "vertical tab travel should animate in tablet motion mode");
        } else {
          assert.equal(await page.evaluate(() => window.vivianPuckFrames.length), 0);
        }
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
        if (process.env.VIVIAN_TEST_SCREENSHOTS) await page.screenshot({
          path: join(process.env.VIVIAN_TEST_SCREENSHOTS, name + "-more.png"), animations: "disabled",
        });
        await (desktop ? nav.getByRole("button", { name: "คู่หู", exact: true }) : nav.locator('a[href="/companion"]')).click();
        await page.waitForURL("**/companion");
        const stage = page.locator(".companion-stage");
        await stage.waitFor();
        const stageBounds = await stage.boundingBox();
        assert.ok(stageBounds);
        const expectedRailWidth = desktop ? 76 : name === "phone" ? 0 : 84;
        assert.ok(Math.abs(stageBounds.x - expectedRailWidth) < 2, name);
        assert.ok(Math.abs(stageBounds.width - (options.viewport.width - expectedRailWidth)) < 2, name);
        if (desktop) {
          const companionRail = page.locator("nav.vs-tabs");
          const railBounds = await companionRail.boundingBox();
          const tabBounds = await companionRail.locator('a[href="/companion"]').boundingBox();
          assert.equal(railBounds?.width, 76);
          assert.equal(tabBounds?.width, 62);
          assert.equal(tabBounds?.height, 58);
          assert.ok(tabBounds.x >= railBounds.x && tabBounds.x + tabBounds.width <= railBounds.x + railBounds.width);
        }
        assert.equal(await stage.locator(".composer-pill").count(), 1);
        if (name === "phone") {
          const link = (label) => page.locator("nav.vs-tabs")
            .locator('a[href="/' + label.toLowerCase() + '"]');
          const isSceneSettings = (url) => url.pathname === "/setting" && url.searchParams.get("panel") === "scenes";
          const settings = page.locator(".is-settings-surface");
          const presets = settings.locator(".scene-grid");
          const preset = (name) => presets.getByRole("button").filter({ has: page.locator(`span[style*="christmas-${name}-4x3.jpg"]`) });

          await link("More").tap({ timeout: 6_000 });
          await page.waitForURL("**/more");
          await page.locator(".vs-cards").getByRole("button", { name: "ฉากหลัง", exact: true }).tap({ timeout: 6_000 });
          await page.waitForURL(isSceneSettings);
          await preset("day").waitFor();
          assert.equal(await stage.count(), 0);
          const saved = page.waitForResponse((res) => new URL(res.url()).pathname === "/api/scenes/preferences" && res.request().method() === "PATCH");
          await preset("night").tap({ timeout: 6_000 });
          assert.equal((await saved).status(), 200);
          assert.equal(scenePrefs.preset, "night");
          await link("Companion").tap({ timeout: 6_000 });
          await page.waitForURL("**/companion");
          await stage.locator('.scene-layer[style*="christmas-night-4x3.jpg"]').waitFor();

          await page.goto(new URL("/companion?panel=scenes", base).toString());
          await page.waitForURL(isSceneSettings);
          await preset("night").and(presets.locator("button.is-selected")).waitFor();
          await link("More").tap({ timeout: 6_000 });
          await page.waitForURL("**/more");
          await link("Chat").tap({ timeout: 6_000 });
          await page.waitForURL("**/chat");
          await page.goto(new URL("/setting?panel=voice", base).toString());
          await link("More").tap({ timeout: 6_000 });
          await page.waitForURL("**/more");
          await page.evaluate(() => sessionStorage.setItem("vivian-open-panel", "voice"));
          await page.goto(new URL("/companion", base).toString());
          await link("More").tap({ timeout: 6_000 });
          await page.waitForURL("**/more");
          await page.goto(new URL("/companion?panel=character", base).toString());
          assert.equal(new URL(page.url()).pathname, "/setting");
          assert.equal(new URL(page.url()).searchParams.get("panel"), "character");
        }
        assert.deepEqual(errors, [], name);
      } finally {
        await context.close();
      }
    }
  } finally {
    await browser.close();
  }
});
