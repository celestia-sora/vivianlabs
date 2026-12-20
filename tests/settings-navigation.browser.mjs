import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { test } from "node:test";
import { chromium, webkit } from "playwright";

const base = new URL(process.env.VIVIAN_TEST_BASE);
assert.ok((base.protocol === "http:" && base.hostname === "127.0.0.1") ||
  (process.env.VIVIAN_TEST_PROD === "1" && base.origin === "https://vivianlabs.vercel.app"));
assert.equal(base.pathname, "/");
const useWebkit = process.env.VIVIAN_TEST_ENGINE === "webkit";
const options = [
  { name: "Galaxy A55", width: 384, height: 832, touch: true, rail: 0, go: "More" },
  { name: "compact tablet at breakpoint", width: 740, height: 1000, touch: true, rail: 84, go: "Chat" },
  { name: "iPad portrait", width: 820, height: 1180, touch: true, rail: 84, go: "Companion" },
  { name: "desktop", width: 1440, height: 900, touch: false, rail: 76, go: "Chat" },
];
const profile = { displayName: "Nav fixture", relationship: "close_friend", onboarded: true };
const payloads = {
  "/api/account": { user: { id: "nav-fixture", email: "nav@example.test" }, tier: "free", storage: { usedBytes: 0, limitBytes: null }, userProfile: profile, capabilities: {} },
  "/api/user-profile": { userId: "nav-fixture", profile },
  "/api/conversations": { conversations: [], messages: [], ok: true, hasMore: false },
  "/api/voice/preferences": { speechLanguage: "th" },
  "/api/models": { models: [], tier: "free", cloudAllowed: false, preference: null },
  "/api/scenes": { scenes: [], preferences: { preset: "day", autoScene: false } },
};

test("Settings keeps its own panel clear of the shared app navigation", { timeout: 100_000 }, async (t) => {
  const executablePath = process.env.VIVIAN_TEST_BROWSER;
  const browser = useWebkit ? await webkit.launch() : await chromium.launch({
    headless: true, ...(executablePath ? { executablePath } : existsSync(chromium.executablePath()) ? {} : { channel: "chrome" }),
  });
  try {
    for (const { name, width, height, touch, rail, go } of options) {
      await t.test(name, async () => {
        const context = await browser.newContext({ viewport: { width, height }, hasTouch: touch, isMobile: touch,
          reducedMotion: "reduce", serviceWorkers: "block" });
        try {
          await context.route("**/*", (route) => {
            const request = route.request(), url = new URL(request.url());
            if (url.origin !== base.origin || request.method() !== "GET") return route.abort();
            if (!url.pathname.startsWith("/api/")) return route.continue();
            return route.fulfill(Object.hasOwn(payloads, url.pathname) ? { json: payloads[url.pathname] }
              : { status: 503, json: { error: "Outside navigation fixture" } });
          });
          await context.addInitScript(() => localStorage.setItem("vivian_auth_token", "nav-fixture-only"));
          const page = await context.newPage();
          page.setDefaultTimeout(10_000);
          page.setDefaultNavigationTimeout(30_000);
          await page.goto(new URL("/setting?section=personality", base).href, { waitUntil: "domcontentloaded" });
          const nav = page.getByRole("navigation", { name: "Main", exact: true });
          const panel = page.locator(".floating-overlay.is-visible .menu-window");
          await panel.waitFor();
          await nav.waitFor();
          const n = await nav.boundingBox(), p = await panel.boundingBox();
          assert.ok(n && p, "Panel and app navigation rendered");
          assert.ok(p.x >= -1 && p.x + p.width <= width + 1 && p.y >= -1 && p.y + p.height <= height + 1, JSON.stringify(p));
          if (rail) {
            assert.ok(Math.abs(n.x) <= 1 && Math.abs(n.y) <= 1 && Math.abs(n.width - rail) <= 1 && n.height >= height - 1, JSON.stringify(n));
            assert.ok(p.x >= n.x + n.width - 1, "Settings does not cover the rail: " + JSON.stringify(p));
            assert.ok(Math.abs((p.x + p.width / 2) - (width + rail) / 2) < 2, "Panel centered beside rail");
          } else {
            assert.ok(n.y > height * .85 && Math.abs(n.width - width) <= 1 && n.y + n.height >= height - 1, JSON.stringify(n));
            assert.ok(p.y + p.height <= n.y + 1, "Settings does not cover the phone bar");
          }
          if (!touch) assert.ok(await panel.getByRole("complementary", { name: "Vivian Preferences Navigation" }).isVisible());
          const more = nav.getByRole("link", { name: "More", exact: true });
          assert.equal(await more.getAttribute("aria-current"), "page");
          for (const name of ["Chat", "Companion", "More"]) {
            const link = nav.getByRole("link", { name, exact: true });
            assert.ok(await link.evaluate((el) => {
              const { x, y, width, height } = el.getBoundingClientRect();
              return el.contains(document.elementFromPoint(x + width / 2, y + height / 2));
            }), name + " is reachable");
          }
          const target = nav.getByRole("link", { name: go, exact: true });
          if (touch) await target.tap(); else await target.click();
          await page.waitForURL((url) => url.pathname === "/" + go.toLowerCase(), { waitUntil: "domcontentloaded" });
        } finally { await context.close(); }
      });
    }
  } finally { await browser.close(); }
});
