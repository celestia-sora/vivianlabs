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
  { name: "phone", viewport: { width: 384, height: 832 }, isMobile: true, hasTouch: true },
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
        await context.route("**/*", async (route) => {
          const url = new URL(route.request().url());
          if (url.origin !== base.origin) return route.abort();
          if (!url.pathname.startsWith("/api/")) return route.continue();
          const payloads = {
            "/api/account": { user: { id: "layout-test", email: "layout@example.test" }, userProfile: profile },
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
            if (this.classList.contains("vs-tab-puck")) window.vivianPuckFrames.push(frames);
            return animate.call(this, frames, timing);
          };
        });
        const page = await context.newPage();
        const errors = [];
        page.on("pageerror", (error) => errors.push(error.stack || error.message));
        await page.goto(new URL("/chat", base).toString());
        const main = page.locator("main.vs-page");
        const desktop = name === "desktop";
        const rail = page.getByRole("navigation", { name: "Main", exact: true });
        const sidebar = page.getByRole("complementary", { name: "Vivian workspace" });
        const nav = desktop ? sidebar : rail;
        await nav.waitFor();
        const bounds = await nav.boundingBox();
        assert.ok(bounds);
        if (desktop) {
          assert.ok(bounds.width >= 230 && bounds.height > 800, JSON.stringify(await nav.evaluate((node) => [node, node.parentElement, node.closest("main")].map((el) => ({ cls: el.className, rect: el.getBoundingClientRect().toJSON(), side: getComputedStyle(el).getPropertyValue("--vivian-side"), position: getComputedStyle(el).position, transform: getComputedStyle(el).transform })))));
          assert.equal(await rail.isVisible(), false);
          assert.equal(await sidebar.getByText("Chats", { exact: true }).isVisible(), true);
          assert.equal(await page.getByRole("dialog", { name: "Menu" }).isVisible(), false);
        } else if (name === "phone") {
          assert.ok(bounds.y > 700 && bounds.width >= 380);
        } else {
          assert.ok(bounds.x <= 1 && bounds.y <= 1 && bounds.width < 100 && bounds.height >= options.viewport.height - 2);
        }
        assert.equal(await main.locator(".vs-composer form").count(), 1);
        assert.equal(await page.locator('a[href="/home"],a[href="/home/"]').count(), 0);
        if (!desktop) {
          await page.getByRole("button", { name: "Open menu", exact: true }).click();
          const menu = page.getByRole("dialog", { name: "Menu" });
          await menu.waitFor();
          await page.keyboard.press("Escape");
          await menu.waitFor({ state: "hidden" });
        }
        await nav.getByRole("button", { name: "More", exact: true }).click();
        await page.waitForURL("**/more");
        const cards = page.locator(".vs-cards");
        await cards.locator(".vs-card").first().waitFor();
        const columns = await cards.evaluate((node) => getComputedStyle(node).gridTemplateColumns.split(" ").length);
        assert.equal(columns, desktop ? 4 : name === "phone" ? 2 : 3, name);
        if (desktop) assert.equal(await page.getByRole("button", { name: "Settings", exact: true }).count(), 1);
        if (name === "tablet") {
          const frames = await page.evaluate(() => window.vivianPuckFrames);
          assert.ok(frames.some((travel) => /^translate\(0px,-[0-9.]+px\)/.test(travel[0].transform)),
            "vertical tab travel should animate in tablet motion mode");
        } else {
          assert.equal(await page.evaluate(() => window.vivianPuckFrames.length), 0);
        }
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
        if (process.env.VIVIAN_TEST_SCREENSHOTS) await page.screenshot({
          path: join(process.env.VIVIAN_TEST_SCREENSHOTS, name + "-more.png"), animations: "disabled",
        });
        await nav.getByRole("button", { name: "Companion", exact: true }).click();
        await page.waitForURL("**/companion");
        const stage = page.locator(".companion-stage");
        await stage.waitFor();
        const stageBounds = await stage.boundingBox();
        assert.ok(stageBounds);
        assert.ok(Math.abs(stageBounds.x - (desktop ? 104 : name === "phone" ? 0 : 84)) < 2, name);
        assert.equal(await stage.locator(".composer-pill").count(), 1);
        assert.deepEqual(errors, [], name);
      } finally {
        await context.close();
      }
    }
  } finally {
    await browser.close();
  }
});
