import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import test from "node:test";
import { chromium, webkit } from "playwright";

const base = new URL(process.env.VIVIAN_TEST_BASE);
assert.ok((base.hostname === "127.0.0.1" && base.protocol === "http:") ||
  (process.env.VIVIAN_TEST_PROD === "1" && base.origin === "https://vivianlabs.vercel.app"));
const engine = process.env.VIVIAN_TEST_ENGINE === "webkit" ? webkit : chromium;

test("landing and auth pages share the same app language without changing sign-in", { timeout: 60_000 }, async () => {
  const browser = await engine.launch({
    headless: true,
    ...(engine === chromium && process.env.VIVIAN_TEST_BROWSER ? { executablePath: process.env.VIVIAN_TEST_BROWSER } : engine === webkit || existsSync(engine.executablePath()) ? {} : { channel: "chrome" }),
  });
  try {
    const context = await browser.newContext({ viewport: { width: 384, height: 832 }, hasTouch: true, isMobile: true, serviceWorkers: "block" });
    await context.route("**/*", (route) => {
      const request = route.request();
      const url = new URL(request.url());
      return request.method() === "GET" && url.origin === base.origin && !url.pathname.startsWith("/api/")
        ? route.continue() : route.abort();
    });
    const landing = await context.newPage();
    await landing.goto(new URL("/home", base).href, { waitUntil: "domcontentloaded" });
    await landing.locator("#landing-language").click();
    await landing.getByRole("button", { name: "日本語", exact: true }).click();
    await landing.getByRole("link", { name: "Vivianと話す", exact: true }).waitFor();
    assert.equal(await landing.locator("html").getAttribute("lang"), "ja");
    assert.equal(await landing.locator("#cta").getAttribute("href"), "/chat");

    const auth = await context.newPage();
    await auth.goto(new URL("/login", base).href, { waitUntil: "domcontentloaded" });
    await auth.getByRole("heading", { name: "Vivian にログイン" }).waitFor();
    assert.equal(await auth.getByRole("link", { name: "ログイン", exact: true }).getAttribute("href"),
      "https://vivianauth.celestiasora.workers.dev/login");
    await auth.getByRole("combobox").click();
    await auth.getByRole("option", { name: "한국어", exact: true }).click();
    await auth.getByRole("heading", { name: "Vivian에 로그인" }).waitFor();
    await landing.getByRole("link", { name: "Vivian과 대화하기", exact: true }).waitFor();

    await auth.goto(new URL("/access-denied", base).href, { waitUntil: "domcontentloaded" });
    await auth.getByRole("heading", { name: "아직 이 계정으로 들어올 수 없어요" }).waitFor();
    await auth.getByRole("combobox").click();
    await auth.getByRole("option", { name: "简体中文", exact: true }).click();
    await auth.getByRole("heading", { name: "这个账号暂时进不来" }).waitFor();
    await auth.waitForFunction(() => document.documentElement.lang === "zh-Hans");
  } finally {
    await browser.close();
  }
});
