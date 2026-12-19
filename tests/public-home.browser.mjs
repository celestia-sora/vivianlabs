import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { chromium } from "playwright";

const rawBase = process.env.VIVIAN_TEST_BASE;
assert.ok(rawBase, "Set VIVIAN_TEST_BASE to a running local Vivian server.");
const base = new URL(rawBase);
assert.equal(base.protocol, "http:");
assert.equal(base.hostname, "127.0.0.1");

const url = (path) => new URL(path, base).toString();
let browser;

before(async () => {
  const executablePath = process.env.VIVIAN_TEST_BROWSER;
  browser = await chromium.launch({
    headless: true,
    ...(executablePath ? { executablePath } : existsSync(chromium.executablePath()) ? {} : { channel: "chrome" }),
  });
});
after(async () => browser?.close());

for (const { name, width, height, mobile } of [
  { name: "desktop", width: 1440, height: 900, mobile: false },
  { name: "a55", width: 384, height: 832, mobile: true },
  { name: "small-phone", width: 320, height: 680, mobile: true },
]) {
  test(`public landing is usable without a session on ${name}`, async (t) => {
    const context = await browser.newContext({
      viewport: { width, height },
      isMobile: mobile,
      hasTouch: mobile,
      reducedMotion: "reduce",
      serviceWorkers: "block",
    });
    t.after(() => context.close());

    const blocked = [];
    await context.route("**/*", (route) => {
      const request = new URL(route.request().url());
      if (request.origin === base.origin && !request.pathname.startsWith("/api/")) return route.continue();
      blocked.push(request.href);
      return route.abort();
    });

    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.addInitScript(() => {
      window.__landingViolations = [];
      document.addEventListener("securitypolicyviolation", (event) => {
        window.__landingViolations.push(event.violatedDirective);
      });
    });

    const response = await page.goto(url("/home"), { waitUntil: "load" });
    assert.equal(response.status(), 200);
    assert.equal(new URL(page.url()).pathname, "/home");
    const policy = response.headers()["content-security-policy"];
    assert.match(policy, /script-src 'self'(?:;|$)/);
    assert.match(policy, /connect-src 'none'(?:;|$)/);
    assert.match(policy, /frame-ancestors 'none'(?:;|$)/);
    const publicFile = await context.request.get(url("/vivian-home/index.html"));
    assert.equal(publicFile.headers()["content-security-policy"], policy);

    assert.equal(await page.locator("html").getAttribute("lang"), "th");
    assert.equal(await page.getByRole("heading", { level: 1, name: "พบกับ Vivian" }).isVisible(), true);
    assert.equal(await page.getByRole("navigation", { name: "Main", exact: true }).count(), 0);
    assert.equal(await page.locator("script, iframe, form, dialog").count(), 0);
    assert.equal(await page.getByText(/ไม่มีโมเดลแถม/).isVisible(), true);
    for (const id of ["top", "main", "family-grid", "release-300", "showcase", "work", "cta"]) {
      assert.equal(await page.locator("#" + id).count(), 1, "Existing fragment #" + id);
    }

    const chat = page.getByRole("link", { name: "เริ่มคุยกับ Vivian", exact: true });
    assert.equal(await page.locator('a[href="/chat"]').count(), 1);
    assert.equal(await chat.getAttribute("href"), "/chat");
    assert.equal(await chat.getAttribute("target"), null);
    const bounds = await chat.boundingBox();
    assert.ok(bounds.height >= 44 && bounds.y < height, "The chat link is large enough and above the fold");

    const hero = page.getByRole("img");
    assert.equal(await hero.count(), 1);
    assert.match(await hero.getAttribute("src"), /\/vivian-live-preview\.jpg$/);
    assert.equal(await hero.evaluate((img) => img.complete && img.naturalWidth > 0), true);
    assert.equal(await hero.evaluate((img) => getComputedStyle(img.closest("figure")).animationName), "none");

    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), true);
    assert.deepEqual(await context.storageState(), { cookies: [], origins: [] });
    assert.deepEqual(await page.evaluate(() => window.__landingViolations), []);
    assert.deepEqual(blocked, []);
    assert.deepEqual(errors, []);

    if (!mobile) {
      await page.keyboard.press("Tab");
      assert.equal(await chat.evaluate((link) => document.activeElement === link), true);
      assert.equal(await chat.evaluate((link) => getComputedStyle(link).outlineStyle), "solid");
    }

    const screenshots = process.env.VIVIAN_TEST_SCREENSHOTS;
    if (screenshots) {
      await page.mouse.move(0, 0);
      await page.locator("body").click({ position: { x: 2, y: 2 } });
      await page.screenshot({ path: join(screenshots, `vivian-home-${name}.png`), fullPage: true });
    }
  });
}

test("the chat link opens the real same-origin route in the same tab with JavaScript off", async (t) => {
  const context = await browser.newContext({ javaScriptEnabled: false });
  t.after(() => context.close());
  const page = await context.newPage();
  await page.goto(url("/home"), { waitUntil: "load" });
  const [chatResponse] = await Promise.all([
    page.waitForResponse((response) => response.url() === url("/chat") && response.request().isNavigationRequest()),
    page.getByRole("link", { name: "เริ่มคุยกับ Vivian", exact: true }).click(),
  ]);
  assert.equal(chatResponse.status(), 200);
  assert.equal(new URL(page.url()).pathname, "/chat");
  assert.equal(context.pages().length, 1);
});
