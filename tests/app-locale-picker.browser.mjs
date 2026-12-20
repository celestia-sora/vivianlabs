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
const user = { id: "picker-fixture", email: "picker@example.test" };
const profile = { displayName: "Picker QA", relationship: "close_friend", onboarded: true };
const fixtures = {
  "/api/account": { user, tier: "free", userProfile: profile, storage: { usedBytes: 0, limitBytes: null }, capabilities: {} },
  "/api/user-profile": { userId: user.id, profile },
  "/api/voice/preferences": { speechLanguage: "global" },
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
      menu: box(menu),
      options: Array.from(menu.querySelectorAll('[role="option"]'), (option) => {
        const label = option.querySelector("span:last-child") ?? option;
        const area = box(option);
        const textRange = document.createRange();
        textRange.selectNodeContents(label);
        const { x, y, width, height } = textRange.getBoundingClientRect();
        const style = getComputedStyle(label);
        // Read the actual rendered row fill from a PNG later, not from the
        // option's often-transparent background-color property.
        const sample = { x: Math.floor(area.x + 7), y: Math.floor(area.y + area.height / 2) };
        return {
          name: label.textContent.trim(), area, text: { x, y, width, height }, sample,
          hit: hit(option, x + width / 2, y + height / 2),
          sampleInside: hit(option, sample.x + 0.5, sample.y + 0.5),
          ink: rgba(style.webkitTextFillColor || style.color),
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
    option.contrast = Number(contrast(option.ink, option.surface).toFixed(2));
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
  for (const { name, area, text, hit, contrast } of options) {
    if (!within(area) || !within(text) || !hit) failures.push(name + " is cut off or covered");
    if (!(contrast >= 4.5)) failures.push(name + " text contrast is below 4.5:1 (" + (contrast ?? "sample hidden") + ")");
  }
  return failures;
}

test("Language picker fully fits and has readable selected/unselected text in the app theme", { timeout: 140_000 }, async (t) => {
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
        await context.routeWebSocket("**/*", (socket) => socket.close());
        await context.route("**/*", (route) => {
          const request = route.request(), url = new URL(request.url());
          if (url.origin !== base.origin || request.method() !== "GET") return route.abort();
          if (url.pathname !== "/api" && !url.pathname.startsWith("/api/")) return route.continue();
          return route.fulfill(Object.hasOwn(fixtures, url.pathname) ? { json: fixtures[url.pathname] }
            : { status: 503, json: { error: "Outside language picker fixture" } });
        });
        await context.addInitScript((appTheme) => {
          localStorage.setItem("vivian_auth_token", "language-picker-fixture-only");
          localStorage.setItem("vivian-theme", appTheme);
          localStorage.setItem("vivian-app-locale", "th");
        }, scenario.theme);
        const page = await context.newPage();
        page.setDefaultTimeout(9_000);
        await page.goto(new URL("/setting?section=personality", base).href, { waitUntil: "domcontentloaded" });
        const trigger = page.locator('[data-app-language] button[aria-haspopup="listbox"]');
        await trigger.waitFor();
        await page.waitForFunction(({ theme, system }) => document.documentElement.dataset.vivianTheme === theme &&
          window.matchMedia("(prefers-color-scheme: dark)").matches === (system === "dark"), scenario);
        await trigger.evaluate((node) => node.scrollIntoView({ block: "center", inline: "nearest" }));
        await trigger.press("Enter");
        const menu = page.getByRole("listbox");
        await menu.waitFor();
        assert.equal(await menu.getAttribute("id"), await trigger.getAttribute("aria-controls"));
        for (const name of languageNames) await menu.getByRole("option", { name, exact: true }).waitFor();
        assert.equal(await menu.getByRole("option").count(), languageNames.length);
        assert.equal(await menu.getByRole("option", { name: "ไทย", exact: true }).getAttribute("aria-selected"), "true");
        const sample = await inspectPicker(page, menu);
        const errors = measureFailures(sample);
        if (process.env.VIVIAN_TEST_PICKER_DETAILS === "1") t.diagnostic(JSON.stringify(sample));
        assert.deepEqual(errors, [], JSON.stringify(sample));

        await page.keyboard.press("Escape");
        await menu.waitFor({ state: "hidden" });
        assert.equal(await trigger.evaluate((node) => document.activeElement === node), true, "Escape restores trigger focus");
        if (scenario.touch) await trigger.tap(); else await trigger.click();
        const option = menu.getByRole("option", { name: "简体中文", exact: true });
        if (scenario.touch) await option.tap(); else await option.click();
        await menu.waitFor({ state: "hidden" });
        await page.waitForFunction(() => document.documentElement.lang === "zh-Hans");
        assert.equal(await trigger.evaluate((node) => document.activeElement === node), true, "selection restores trigger focus");
      } finally {
        await context.close();
      }
    });
  } finally {
    await browser.close();
  }
});
