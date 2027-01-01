import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { test } from "node:test";
import { chromium, webkit } from "playwright";
import sharp from "sharp";

const base = new URL(process.env.VIVIAN_TEST_BASE);
assert.ok((base.protocol === "http:" && base.hostname === "127.0.0.1") ||
  (process.env.VIVIAN_TEST_PROD === "1" && base.origin === "https://vivianlabs.vercel.app"),
"Use loopback or explicitly opt in to the canonical Vivian production origin.");
assert.equal(base.href, base.origin + "/");

const engine = process.env.VIVIAN_TEST_ENGINE === "webkit" ? webkit : chromium;
const variants = [
  { name: "320px light app over dark system", viewport: { width: 320, height: 740 }, theme: "light", system: "dark", touch: true },
  { name: "360px dark app over light system", viewport: { width: 360, height: 780 }, theme: "dark", system: "light", touch: true },
  { name: "A55 384px light", viewport: { width: 384, height: 832 }, theme: "light", system: "light", touch: true, a55: true },
  { name: "A55 384px dark", viewport: { width: 384, height: 832 }, theme: "dark", system: "dark", touch: true, a55: true },
  { name: "iPad-size tablet", viewport: { width: 820, height: 1180 }, theme: "light", system: "dark", touch: true },
  { name: "desktop", viewport: { width: 1440, height: 900 }, theme: "dark", system: "light", touch: false },
];
const languageNames = ["ไทย", "English", "日本語", "한국어", "简体中文"];
const replyModes = ["en", "global", "ja", "ko", "th", "zh"];
const user = { id: "picker-fixture", email: "picker@example.test" };
const profile = { displayName: "Picker QA", relationship: "close_friend", onboarded: true };
const fixtures = {
  "/api/account": { user, tier: "free", userProfile: profile, storage: { usedBytes: 0, limitBytes: null }, capabilities: {} },
  "/api/user-profile": { userId: user.id, profile },
  "/api/conversations": { conversations: [], messages: [], nextCursor: null, nextOffset: null },
  "/api/models": { models: [], tier: "free", cloudAllowed: false, preference: null },
  "/api/scenes": { scenes: [], preferences: { preset: "day", autoScene: false } },
};

function luminance(rgb) {
  const linear = rgb.map((byte) => {
    const c = byte / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return linear[0] * 0.2126 + linear[1] * 0.7152 + linear[2] * 0.0722;
}

function contrast(rgba, surface) {
  const byteAlpha = rgba[3] / 255;
  const ink = rgba.slice(0, 3).map((channel, i) => channel * byteAlpha + surface[i] * (1 - byteAlpha));
  const tones = [luminance(ink), luminance(surface)].sort((a, b) => b - a);
  return (tones[0] + 0.05) / (tones[1] + 0.05);
}

async function inspectPicker(page, listbox) {
  const measured = await listbox.evaluate((menu) => {
    const box = (element) => {
      const { x, y, width, height } = element.getBoundingClientRect();
      return { x, y, width, height };
    };
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 1;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    const rgba = (color) => {
      context.clearRect(0, 0, 1, 1);
      context.fillStyle = "black";
      context.fillStyle = color;
      context.fillRect(0, 0, 1, 1);
      return Array.from(context.getImageData(0, 0, 1, 1).data);
    };
    const hit = (element, x, y) => element.contains(document.elementFromPoint(x, y));
    return {
      viewport: { width: document.documentElement.clientWidth, height: window.innerHeight },
      menu: box(menu.closest(".vivian-choice-drawer") ?? menu),
      options: Array.from(menu.querySelectorAll('[role="option"]'), (option) => {
        const area = box(option);
        const walk = document.createTreeWalker(option, NodeFilter.SHOW_TEXT);
        const labels = [];
        for (let text = walk.nextNode(); text; text = walk.nextNode()) {
          const label = text.textContent.trim();
          if (!label) continue;
          const range = document.createRange();
          range.selectNodeContents(text);
          const { x, y, width, height } = range.getBoundingClientRect();
          const style = getComputedStyle(text.parentElement);
          if (!width || !height || style.visibility !== "visible") continue;
          labels.push({ label, rect: { x, y, width, height },
            hit: hit(option, x + width / 2, y + height / 2), ink: rgba(style.webkitTextFillColor || style.color) });
        }
        // Read the actual rendered row fill from a PNG later, not from the
        // option's often-transparent background-color property.
        const sample = { x: Math.floor(area.x + 7), y: Math.floor(area.y + area.height / 2) };
        return {
          name: labels.map(({ label }) => label).join(" "), area, labels, sample,
          sampleInside: hit(option, sample.x + 0.5, sample.y + 0.5),
        };
      }),
    };
  });
  const { data, info } = await sharp(await page.screenshot({ animations: "disabled", scale: "css" }))
    .removeAlpha().raw().toBuffer({ resolveWithObject: true });
  for (const option of measured.options) {
    const { x, y } = option.sample;
    if (!option.sampleInside || x < 0 || y < 0 || x >= info.width || y >= info.height) continue;
    const pixel = (y * info.width + x) * info.channels;
    option.surface = Array.from(data.subarray(pixel, pixel + 3));
    for (const label of option.labels) label.contrast = Number(contrast(label.ink, option.surface).toFixed(2));
  }
  return measured;
}

function measureFailures({ menu, options, viewport }) {
  // CSS pixels are sometimes fractional; don't let 0.5 px of rounding fail
  // a fit, but sample the text itself to catch clipped ancestors as well.
  const within = ({ x, y, width, height }) => x >= -0.5 && y >= -0.5 &&
    x + width <= viewport.width + 0.5 && y + height <= viewport.height + 0.5;
  const failures = [];
  if (!within(menu)) failures.push("listbox extends beyond the viewport");
  for (const { name, area, labels } of options) {
    if (!labels.length || !within(area) || labels.some(({ rect, hit }) => !within(rect) || !hit)) {
      failures.push(name + " is cut off or covered");
    }
    for (const { label, contrast } of labels) if (!(contrast >= 4.5)) {
      failures.push(label + " text contrast is below 4.5:1 (" + (contrast ?? "sample hidden") + ")");
    }
  }
  return failures;
}

async function checkOpenedPicker(page, trigger, t) {
  await trigger.waitFor();
  await trigger.evaluate((node) => node.scrollIntoView({ block: "center", inline: "nearest" }));
  await trigger.press("Enter");
  const menu = page.getByRole("listbox");
  await menu.waitFor();
  const drawer = menu.locator("xpath=ancestor::*[@role='dialog']");
  assert.equal(await drawer.getAttribute("id"), await trigger.getAttribute("aria-controls"));
  const bounds = await drawer.boundingBox();
  assert.ok(bounds && bounds.height < await page.evaluate(() => innerHeight * .65), "drawer leaves the page visible");
  assert.ok(Math.abs(bounds.y + bounds.height - await page.evaluate(() => innerHeight)) < 2, "drawer sits at the bottom");
  const sample = await inspectPicker(page, menu);
  if (process.env.VIVIAN_TEST_PICKER_DETAILS === "1") t.diagnostic(JSON.stringify(sample));
  assert.deepEqual(measureFailures(sample), [], JSON.stringify(sample));
  return menu;
}

async function focusReturns(trigger) {
  assert.equal(await trigger.evaluate((node) => document.activeElement === node), true, "picker restores trigger focus");
}

test("App and reply language pickers fit and have readable selected/unselected text", { timeout: 140_000 }, async (t) => {
  const executablePath = process.env.VIVIAN_TEST_BROWSER;
  const browser = await engine.launch({
    headless: true,
    ...(executablePath ? { executablePath } : engine === webkit || existsSync(engine.executablePath()) ? {} : { channel: "chrome" }),
  });
  try {
    for (const scenario of variants) await t.test(scenario.name, async () => {
      const context = await browser.newContext({
        viewport: scenario.viewport, hasTouch: scenario.touch, isMobile: scenario.touch, colorScheme: scenario.system,
        reducedMotion: "reduce", serviceWorkers: "block", deviceScaleFactor: 1,
        ...(scenario.a55 && engine === chromium ? {
          userAgent: "Mozilla/5.0 (Linux; Android 15; SAMSUNG SM-A556E) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/28.0 Chrome/130.0.0.0 Mobile Safari/537.36",
        } : {}),
      });
      try {
        const replyWrites = [];
        let replyMode = "global";
        await context.routeWebSocket("**/*", socket => {
          if (new URL(socket.url()).host === base.host) socket.connectToServer();
          else socket.close();
        });
        await context.route("**/*", (route) => {
          const request = route.request(), url = new URL(request.url()), method = request.method();
          if (url.origin !== base.origin) return route.abort();
          if (url.pathname === "/api/voice/preferences") {
            if (method === "GET") return route.fulfill({ json: { speechLanguage: replyMode } });
            if (method !== "PATCH") return route.abort();
            const value = request.postDataJSON()?.speechLanguage;
            replyWrites.push(value);
            if (!replyModes.includes(value)) return route.abort();
            replyMode = value;
            return route.fulfill({ json: { speechLanguage: replyMode } });
          }
          if (method !== "GET") return route.abort();
          if (url.pathname !== "/api" && !url.pathname.startsWith("/api/")) return route.continue();
          return route.fulfill(Object.hasOwn(fixtures, url.pathname) ? { json: fixtures[url.pathname] }
            : { status: 503, json: { error: "Outside language picker fixture" } });
        });
        await context.addInitScript((appTheme) => {
          localStorage.setItem("vivian_auth_token", "language-picker-fixture-only");
          localStorage.setItem("vivian-theme", appTheme);
          if (!localStorage.getItem("vivian-app-locale")) localStorage.setItem("vivian-app-locale", "th");
          if (!localStorage.getItem("vivian-speech-language")) localStorage.setItem("vivian-speech-language", "global");
        }, scenario.theme);
        const page = await context.newPage();
        page.setDefaultTimeout(9_000);
        await page.goto(new URL("/setting?section=personality", base).href, { waitUntil: "domcontentloaded" });
        const trigger = page.locator('[data-app-language] button[aria-haspopup="dialog"]');
        await trigger.waitFor();
        await page.waitForFunction(({ theme, system }) => document.documentElement.dataset.vivianTheme === theme &&
          window.matchMedia("(prefers-color-scheme: dark)").matches === (system === "dark"), scenario);
        const menu = await checkOpenedPicker(page, trigger, t);
        for (const name of languageNames) await menu.getByRole("option", { name, exact: true }).waitFor();
        assert.equal(await menu.getByRole("option").count(), languageNames.length);
        assert.equal(await menu.getByRole("option", { name: "ไทย", exact: true }).getAttribute("aria-selected"), "true");

        await page.keyboard.press("Escape");
        await menu.waitFor({ state: "hidden" });
        await focusReturns(trigger);
        if (scenario.touch) await trigger.tap(); else await trigger.click();
        const option = menu.getByRole("option", { name: "简体中文", exact: true });
        if (scenario.touch) await option.tap(); else await option.click();
        await menu.waitFor({ state: "hidden" });
        await page.waitForFunction(() => document.documentElement.lang === "zh-Hans");
        await focusReturns(trigger);
        assert.deepEqual(replyWrites, [], "choosing an app language does not write reply settings");

        if (scenario.a55) {
          for (const path of [null, "/setting?panel=voice"]) {
            if (path) await page.goto(new URL(path, base).href, { waitUntil: "domcontentloaded" });
            await page.waitForFunction(() => document.documentElement.lang === "zh-Hans");
            const replyTrigger = page.locator('[data-reply-language] button[aria-haspopup="dialog"]');
            const replyMenu = await checkOpenedPicker(page, replyTrigger, t);
            const modes = replyMenu.getByRole("option");
            assert.deepEqual((await modes.evaluateAll((rows) => rows.map((row) => row.dataset.replyLanguageOption))).sort(), replyModes);
            assert.equal(await modes.and(page.locator('[data-reply-language-option="global"]')).innerText(), "Mixed");
            const active = path ? "ja" : "global";
            assert.equal(await modes.and(page.locator('[data-reply-language-option="' + active + '"]')).getAttribute("aria-selected"), "true");
            const desired = path ? "global" : "ja";
            const changed = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/voice/preferences" &&
              response.request().method() === "PATCH");
            await modes.and(page.locator('[data-reply-language-option="' + desired + '"]')).tap();
            await replyMenu.waitFor({ state: "hidden" });
            assert.equal((await changed).ok(), true);
            assert.equal(await page.evaluate(() => document.documentElement.lang), "zh-Hans");
            await focusReturns(replyTrigger);
          }
          assert.deepEqual(replyWrites, ["ja", "global"], "reply selection works in both General and Voice");
        }
      } finally {
        await context.close();
      }
    });
  } finally {
    await browser.close();
  }
});
