import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";

const base = new URL(process.env.VIVIAN_TEST_BASE);
assert.equal(base.protocol, "http:");
assert.equal(base.hostname, "127.0.0.1");

const chatId = "108f0584-c2e7-4266-82cc-e54098da2bce";
const sample = "สวัสดี Vivian วันนี้ฝนตกทั้งวันเลย";
const reply = "พักสักหน่อยไหม เดี๋ยวชงโกโก้ร้อนให้ ☕";
const transcript = [{
  id: chatId,
  title: "ลองคุยกับ Vivian",
  updatedAt: Date.now(),
  messages: [
    { id: "b677d3f5-d688-4267-b778-41d75755ac01", from: "me", text: sample },
    { id: "1dfba674-dc02-483a-ae08-552aa46f51aa", from: "vivian", text: reply },
  ],
}];
const screenshots = process.env.VIVIAN_TEST_SCREENSHOTS;
const busyNotice = "ระบบตอบกลับของ Vivian ติดขีดจำกัดชั่วคราว ลองใหม่ในอีก 12 วินาทีนะ";
const profile = { displayName: "A55 test", relationship: "close_friend", onboarded: true };

async function fit(page) {
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), true);
}

async function snap(page, name) {
  if (screenshots) await page.screenshot({ path: join(screenshots, name + ".png"), animations: "disabled" });
}

test("A55 app starts in Chat, opens drawer and More, and keeps public Home out of app navigation", async () => {
  const executablePath = process.env.VIVIAN_TEST_BROWSER;
  const browser = await chromium.launch({
    headless: true,
    ...(executablePath ? { executablePath } : existsSync(chromium.executablePath()) ? {} : { channel: "chrome" }),
  });
  try {
    const context = await browser.newContext({
      viewport: { width: 384, height: 832 }, isMobile: true, hasTouch: true,
      deviceScaleFactor: 2, reducedMotion: "reduce", serviceWorkers: "block",
    });
    const calls = [];
    await context.route("**/*", (route) => {
      const url = new URL(route.request().url());
      if (url.origin !== base.origin) return route.abort();
      if (!url.pathname.startsWith("/api/")) return route.continue();
      if (url.pathname === "/api/account") return route.fulfill({ json: { user: { id: "a55-test", email: "local@example.test" }, userProfile: profile } });
      if (url.pathname === "/api/user-profile") return route.fulfill({ json: { userId: "a55-test", profile } });
      if (url.pathname === "/api/conversations") return route.fulfill({ json: { conversations: [], messages: [], hasMore: false, ok: true } });
      if (url.pathname === "/api/chat") {
        const payload = route.request().postDataJSON();
        calls.push(payload);
        if (payload.messages.at(-1).content === "...") {
          return route.fulfill({
            contentType: "application/x-ndjson",
            body: JSON.stringify({ event: "reply", status: 503, data: { code: "CHAT_UPSTREAM_BUSY", error: busyNotice, retryAfterSeconds: 12 } }) + "\n",
          });
        }
        return route.fulfill({ json: { text: "ตอบจากพรีวิวทดสอบเท่านั้น" } });
      }
      if (url.pathname === "/api/voice/preferences") return route.fulfill({ json: { speechLanguage: "th" } });
      return route.fulfill({ status: 503, json: { error: "Not part of the mobile test fixture" } });
    });
    await context.addInitScript(([id, history]) => {
      localStorage.setItem("vivian_auth_token", "a55-local-only");
      if (!localStorage.getItem("fixture-seeded")) {
        localStorage.setItem("vivian-active-conversation", id);
        localStorage.setItem("vivian-conversations-v1", JSON.stringify(history));
        localStorage.setItem("fixture-seeded", "true");
      }
    }, [chatId, transcript]);
    const page = await context.newPage();
    await page.goto(new URL("/", base).toString());
    const nav = page.getByRole("navigation", { name: "Main", exact: true });
    await nav.waitFor();
    assert.equal(new URL(page.url()).pathname, "/chat");
    for (const label of ["Chat", "Companion", "More"]) await nav.getByRole("button", { name: label, exact: true }).waitFor();
    assert.equal(await nav.getByRole("button").count(), 3);
    assert.equal(await page.locator('a[href="/home"],a[href="/home/"]').count(), 0);
    await page.getByText(sample, { exact: true }).waitFor();
    await page.getByText(reply, { exact: true }).waitFor();
    await fit(page);
    await snap(page, "vivian-a55-chat");

    await page.getByRole("button", { name: "Open menu", exact: true }).click();
    const drawer = page.locator(".vs-drawer-panel");
    await drawer.getByText("Chats", { exact: true }).waitFor();
    await drawer.getByRole("button", { name: /^ลองคุยกับ Vivian/ }).waitFor();
    assert.equal(await drawer.getByRole("button", { name: "Home", exact: true }).count(), 0);
    await snap(page, "vivian-a55-drawer");
    await drawer.getByRole("button", { name: "New", exact: true }).click();
    await page.getByText(sample, { exact: true }).waitFor({ state: "hidden" });
    await snap(page, "vivian-a55-empty-chat");

    const input = page.locator(".vs-composer input:not([type=file]), .vs-composer textarea").last();
    await input.fill("...");
    await page.locator(".vs-composer form button[type=submit]").click();
    await page.getByRole("alert").filter({ hasText: busyNotice }).waitFor();
    assert.equal(await page.getByRole("log").getByText("...", { exact: true }).count(), 1);
    assert.equal(calls.length, 1);
    await snap(page, "vivian-a55-chat-upstream-busy");

    await input.fill("ทดสอบส่งข้อความจากจอ A55");
    await page.getByRole("button", { name: "ส่งข้อความ", exact: true }).click();
    await page.getByText("ตอบจากพรีวิวทดสอบเท่านั้น", { exact: true }).waitFor();
    assert.equal(calls.length, 2);
    await page.getByRole("alert").filter({ hasText: busyNotice }).waitFor({ state: "hidden" });

    await nav.getByRole("button", { name: "More", exact: true }).click();
    await page.waitForURL("**/more");
    await fit(page);
    const cards = page.locator(".vs-card");
    await cards.nth(7).waitFor();
    assert.equal(await cards.count(), 8);
    assert.ok(Math.abs((await cards.nth(0).boundingBox()).y - (await cards.nth(1).boundingBox()).y) < 1);
    assert.ok((await cards.nth(2).boundingBox()).y > (await cards.nth(1).boundingBox()).y);
    await snap(page, "vivian-a55-more");
    const search = page.getByRole("searchbox", { name: "ค้นหาเมนู" });
    await search.fill("scene");
    await cards.nth(1).waitFor({ state: "hidden" });
    assert.equal(await cards.count(), 1);
    await search.fill("");
    const voiceCard = cards.filter({ hasText: "เสียงพูด" });
    await voiceCard.press("p");
    assert.match(await cards.first().textContent(), /เสียงพูด/);
    const start = page.getByRole("button", { name: "โทรหา Vivian" });
    await start.click();
    const call = page.getByRole("dialog", { name: /^Call with/ });
    await call.getByRole("button", { name: "เริ่มสาย", exact: true }).waitFor();
    assert.equal(new URL(page.url()).pathname, "/more");
    await call.getByRole("button", { name: "Close call" }).click();
    await call.waitFor({ state: "hidden" });
    await cards.filter({ hasText: "สไตล์การคุย" }).click();
    await page.waitForURL("**/setting?section=personality");
    await page.getByRole("textbox", { name: "ปรับนิสัยและสไตล์การคุยของ Vivian" }).waitFor();
    await nav.getByRole("button", { name: "More", exact: true }).click();
    await page.waitForURL("**/more");
    const settingsButton = page.locator(".vs-header").getByRole("button", { name: "Settings", exact: true });
    await settingsButton.click();
    await page.waitForURL("**/setting");
    const theme = page.getByRole("switch", { name: "โหมดมืด", exact: true });
    await theme.waitFor();
    assert.equal(await theme.count(), 1);
    assert.equal(await theme.getAttribute("aria-checked"), "false");
    await theme.scrollIntoViewIfNeeded();
    await snap(page, "vivian-a55-settings");
    await theme.click({ timeout: 8000 });
    await page.waitForFunction(() => document.documentElement.dataset.vivianTheme === "dark");
    assert.equal(await theme.getAttribute("aria-checked"), "true");
    await fit(page);

    await page.getByRole("navigation", { name: "Main", exact: true }).getByRole("button", { name: "Companion", exact: true }).click();
    await page.waitForURL("**/companion");
    await fit(page);
  } finally {
    await browser.close();
  }
});
