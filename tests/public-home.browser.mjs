import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { test } from "node:test";
import { chromium } from "playwright";

const base = new URL(process.env.VIVIAN_TEST_BASE);
assert.equal(base.protocol, "http:");
assert.equal(base.hostname, "127.0.0.1");

test("shared landing loads without an app session and keeps original sections and assets", async () => {
  const executablePath = process.env.VIVIAN_TEST_BROWSER;
  const browser = await chromium.launch({
    headless: true,
    ...(executablePath ? { executablePath } : existsSync(chromium.executablePath()) ? {} : { channel: "chrome" }),
  });
  try {
    const context = await browser.newContext({
      viewport: { width: 384, height: 832 },
      isMobile: true,
      hasTouch: true,
      reducedMotion: "reduce",
    });
    await context.route("**/api/**", (route) => route.abort());
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.addInitScript(() => {
      window.__landingViolations = [];
      document.addEventListener("securitypolicyviolation", (event) => {
        window.__landingViolations.push(event.violatedDirective);
      });
    });
    const response = await page.goto(new URL("/home", base).toString(), { waitUntil: "load" });
    assert.equal(response.status(), 200);
    assert.match(response.headers()["content-security-policy"], /script-src 'self'/);
    assert.equal(new URL(page.url()).pathname, "/home");
    await page.locator("h1.hero__title").waitFor();
    for (const id of ["studioIntro", "family-grid", "release-300", "live-poke", "showcase", "cta"]) {
      assert.equal(await page.locator("#" + id).count(), 1, "Original section: " + id);
    }
    assert.equal(await page.getByRole("navigation", { name: "Main", exact: true }).count(), 0);
    assert.ok(await page.locator('a[href="/chat"]').count() > 0);
    assert.equal(await page.evaluate(() => Boolean(window.Lenis)), true);
    assert.equal(await page.evaluate(() => Boolean(localStorage.getItem("vivian_auth_token"))), false);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), true);
    const scene = page.locator("#pokeSceneBg");
    await page.locator('[data-scene="night"]').click();
    assert.match(await scene.getAttribute("src"), /night-4x3/);
    await page.locator('[data-scene="day"]').click();
    assert.match(await scene.getAttribute("src"), /day-4x3/);
    await page.locator("#pokeOrb").click();
    assert.equal(await page.locator("#live-poke").getByText("[slightly flustered]", { exact: true }).count(), 1);
    const demo = page.locator("#quickChatForm");
    await demo.locator("input").fill("วันนี้เหนื่อยจัง");
    await demo.locator('button[type="submit"]').click();
    assert.ok((await demo.locator("#quickChatOutput").textContent()).trim().length > 0);
    assert.equal(new URL(page.url()).pathname, "/home");
    assert.deepEqual(await page.evaluate(() => window.__landingViolations), []);
    assert.deepEqual(errors, []);
    const css = await context.request.get(new URL("/vivian-home/styles.css", base).toString());
    assert.equal(css.status(), 200);
    for (const asset of ["vivian-live-preview.jpg", "christmas-day-4x3.jpg", "christmas-night-4x3.jpg"]) {
      const image = await context.request.get(new URL("/vivian-home/assets/" + asset, base).toString());
      assert.equal(image.status(), 200);
      assert.match(image.headers()["content-type"], /image\/jpeg/);
    }
  } finally {
    await browser.close();
  }
});
