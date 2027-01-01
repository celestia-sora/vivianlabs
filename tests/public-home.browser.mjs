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
  { name: "ipad", width: 820, height: 1180, mobile: false },
  { name: "a55", width: 384, height: 832, mobile: true },
  { name: "small-phone", width: 320, height: 680, mobile: true },
]) {
  test(`public landing is usable without a session on ${name}`, async (t) => {
    const context = await browser.newContext({
      viewport: { width, height },
      locale: "th-TH",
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
    assert.equal(await page.locator(".studio-mark").innerText(), "Vivian");
    assert.equal(await page.locator(".comparison-card.ours h3").innerText(), "Vivian");
    assert.equal(await page.getByRole("heading", { level: 1, name: "นี่คือ Iroha" }).isVisible(), true);
    assert.equal(await page.locator("nav.vs-tabs").count(), 0);
    assert.equal(await page.locator('iframe, form, dialog:not(#landing-language-drawer), script:not([src="/vivian-home/locale.js"])').count(), 0);
    const cards = page.locator(".comparison-card");
    assert.equal(await cards.count(), 4);
    assert.deepEqual(await cards.locator("header a").evaluateAll((links) => links.map((a) => new URL(a.href).hostname)), ["character.ai", "replika.com", "kindroid.ai"]);
    for (let i = 0; i < 4; ++i) {
      assert.deepEqual(await cards.nth(i).locator("dt").allTextContents(), ["ภาษา", "ตัวละคร", "ความจำ", "วิธีคุย"]);
    }
    const first = await cards.nth(0).boundingBox();
    const fourth = await cards.nth(3).boundingBox();
    if (width >= 1000) {
      assert.equal(first.y, fourth.y, "All four apps sit side by side on desktop");
      const dimensions = await cards.locator(".dimension.language").evaluateAll((items) => items.map((el) => el.getBoundingClientRect().y));
      assert.ok(dimensions.every((y) => Math.abs(y - dimensions[0]) < 1), "Equal categories aligned across desktop cards");
    } else {
      assert.ok(fourth.y > first.y, "Small screens wrap comparison cards");
    }
    const sources = page.locator(".comparison-sources");
    await sources.locator("summary").click();
    assert.equal(await sources.locator("a:visible").count(), 9);
    await sources.locator("summary").click();
    const answer = page.locator(".answers details").first();
    await answer.locator("summary").click();
    assert.equal(await answer.getByText(/ไม่มีโมเดลแถม/).isVisible(), true);
    await answer.locator("summary").click();
    for (const id of ["top", "main", "family-grid", "release-300", "showcase", "work", "cta"]) {
      assert.equal(await page.locator("#" + id).count(), 1, "Existing fragment #" + id);
    }

    const chat = page.getByRole("link", { name: "ไปคุยกับ Vivian", exact: true });
    assert.equal(await page.locator('a[href="/chat"]').count(), 1);
    assert.equal(await chat.getAttribute("href"), "/chat");
    assert.equal(await chat.getAttribute("target"), null);
    const bounds = await chat.boundingBox();
    assert.ok(bounds.height >= 44 && bounds.y < height, "The chat link is large enough and above the fold");

    const hero = page.locator(".hero-art");
    assert.equal(await hero.count(), 1);
    assert.match(await hero.getAttribute("src"), /\/iroha-banner\.webp$/);
    assert.equal(await hero.evaluate((img) => img.complete && img.naturalWidth > 0), true);
    const art = await hero.boundingBox();
    const copy = await page.locator(".hero-copy").boundingBox();
    if (mobile) assert.ok(art.y + art.height <= copy.y + 1, "Phone art is above copy");
    else assert.ok(copy.width < art.width * .55, "Wide-screen copy leaves the portrait unobstructed");

    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), true);
    assert.deepEqual(await context.storageState(), { cookies: [], origins: [] });
    assert.deepEqual(await page.evaluate(() => window.__landingViolations), []);
    assert.deepEqual(blocked, []);
    assert.deepEqual(errors, []);

    if (!mobile) {
      await page.locator("#landing-language").focus();
      await page.keyboard.press("Tab");
      assert.equal(await chat.evaluate((link) => document.activeElement === link), true);
      assert.equal(await chat.evaluate((link) => getComputedStyle(link).outlineStyle), "solid");
    }

    const screenshots = process.env.VIVIAN_TEST_SCREENSHOTS;
    if (screenshots) {
      await page.mouse.move(0, 0);
      await page.evaluate(() => { document.activeElement?.blur(); scrollTo(0, 0); });
      await page.screenshot({ path: join(screenshots, `vivian-home-${name}-top.png`) });
      await page.screenshot({ path: join(screenshots, `vivian-home-${name}.png`), fullPage: true });
      await page.locator("#compare").screenshot({ path: join(screenshots, `vivian-home-${name}-compare.png`) });
    }
  });
}

test("the chat link opens the real same-origin route in the same tab with JavaScript off", async (t) => {
  const context = await browser.newContext({ javaScriptEnabled: false, locale: "ja-JP" });
  t.after(() => context.close());
  const page = await context.newPage();
  await page.goto(url("/home"), { waitUntil: "load" });
  assert.equal(await page.getByRole("heading", {name:"เทียบ 4 แอปใน 4 เรื่อง"}).count(),1);
  assert.equal(await page.locator(".comparison-card").count(),4);
  const [chatResponse] = await Promise.all([
    page.waitForResponse((response) => response.url() === url("/chat") && response.request().isNavigationRequest()),
    page.getByRole("link", { name: "ไปคุยกับ Vivian", exact: true }).click(),
  ]);
  assert.equal(chatResponse.status(), 200);
  assert.equal(new URL(page.url()).pathname, "/chat");
  assert.equal(context.pages().length, 1);
});


test("all landing sections follow the UI language; the reply setting is untouched", async (t) => {
  const context = await browser.newContext({viewport:{width:384,height:832},colorScheme:"dark"});
  t.after(() => context.close());
  const page = await context.newPage();
  await page.goto(url("/home"));
  await page.evaluate(() => localStorage.setItem("vivian-speech-language", "global"));
  const picker = page.locator("#landing-language");
  for (const [lang, htmlLang, heading] of [
    ["en","en","Meet Iroha"], ["ja","ja","Irohaに会おう"], ["ko","ko","안녕, Iroha!"],
    ["zh","zh-Hans","认识 Iroha"], ["th","th","นี่คือ Iroha"]
  ]) {
    await picker.click();
    await page.locator(`[data-locale="${lang}"]`).click();
    assert.equal(await page.locator("html").getAttribute("lang"),htmlLang);
    assert.equal(await page.getByRole("heading", {level:1,name:heading}).count(),1);
    assert.equal(await page.locator("[data-t]").evaluateAll(nodes=>nodes.every(n=>n.textContent.trim() && n.textContent !== "undefined")),true);
    for (const key of ["lang", "cvLang", "a2"]) assert.match(await page.locator(`[data-t="${key}"]`).textContent(), /Mixed/);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);
    assert.equal(await page.evaluate(()=>localStorage.getItem("vivian-speech-language")),"global");
  }
  await picker.click();
  await page.locator('[data-locale="en"]').click();
  await page.reload();
  assert.equal(await picker.textContent(),"English");
  await page.locator('a[href="#compare"]').click();
  assert.equal(new URL(page.url()).hash,"#compare");
  const item = page.locator(".answers details").nth(1);
  await item.locator("summary").click();
  assert.ok(await item.getByText(/For multilingual replies/).isVisible());
});
