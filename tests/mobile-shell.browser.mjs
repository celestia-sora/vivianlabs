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
const fixtureAvatar = { id: "loading-fixture-model", byteSize: 128, manifests: [{ path: "test.model3.json", name: "Fixture model" }] };
const fixtureAvatarPreference = { modelId: `${fixtureAvatar.id}:test.model3.json`, lastSelectedAt: new Date().toISOString(), revision: "fixture" };
const fixtureStorage = (used) => ({
  tier: "selected",
  cloudAllowed: true,
  usedBytes: used * 1024 * 1024,
  personalLimitBytes: 512 * 1024 * 1024,
  checkedAt: new Date().toISOString(),
});

function defer() {
  let release;
  const ready = new Promise((resolve) => { release = resolve; });
  return { ready, release };
}
const profile = { displayName: "A55 test", relationship: "close_friend", onboarded: true };

async function fit(page) {
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), true);
}

async function snap(page, name) {
  if (screenshots) await page.screenshot({ path: join(screenshots, name + ".png"), animations: "disabled" });
}

test("A55 Chat, menu, call, Storage and Companion stay usable during local loading", async () => {
  const executablePath = process.env.VIVIAN_TEST_BROWSER;
  const browser = await chromium.launch({
    headless: true,
    ...(executablePath ? { executablePath } : existsSync(chromium.executablePath()) ? {} : { channel: "chrome" }),
  });
  try {
    const context = await browser.newContext({
      viewport: { width: 384, height: 832 }, locale: "th-TH", isMobile: true, hasTouch: true,
      deviceScaleFactor: 2, reducedMotion: "reduce", serviceWorkers: "block",
    });
    const calls = [];
    const busyGate = defer();
    const modelGate = defer();
    const storageFirstGate = defer();
    const storageRefreshGate = defer();
    let storageCalls = 0;
    let serveAvatar = false;
    let serveSelectedTier = false;
    await context.route("**/*", async (route) => {
      const url = new URL(route.request().url());
      if (url.origin !== base.origin) return route.abort();
      if (!url.pathname.startsWith("/api/")) return route.continue();
      if (url.pathname === "/api/account") return route.fulfill({
        json: {
          user: { id: "a55-test", email: "local@example.test" },
          userProfile: profile,
          ...(serveSelectedTier ? { tier: "selected", storage: { usedBytes: 0 }, chatQuota: { used: 0, remaining: 20, limit: 20 } } : {}),
        },
      });
      if (url.pathname === "/api/user-profile") return route.fulfill({ json: { userId: "a55-test", profile } });
      if (url.pathname === "/api/conversations") return route.fulfill({ json: { conversations: [], messages: [], nextOffset: null, nextCursor: null, ok: true } });
      if (url.pathname === "/api/chat") {
        const payload = route.request().postDataJSON();
        calls.push(payload);
        if (payload.messages.at(-1).content === "...") {
          await busyGate.ready;
          return route.fulfill({
            contentType: "application/x-ndjson",
            body: JSON.stringify({ event: "reply", status: 503, data: { code: "CHAT_UPSTREAM_BUSY", error: busyNotice, canRetry: true, retryAfterSeconds: 12 } }) + "\n",
          });
        }
        return route.fulfill({ json: { text: "ตอบจากพรีวิวทดสอบเท่านั้น" } });
      }
      if (url.pathname === "/api/voice/preferences") return route.fulfill({ json: { speechLanguage: "th" } });
      if (url.pathname === "/api/models") return route.fulfill({
        json: { userId: "a55-test", tier: "selected", cloudAllowed: true, models: serveAvatar ? [fixtureAvatar] : [], usage: null, preference: serveAvatar ? fixtureAvatarPreference : null },
      });
      if (url.pathname === `/api/models/${fixtureAvatar.id}`) {
        await modelGate.ready;
        return route.fulfill({ status: 503, json: { error: "Fixture model download ended" } });
      }
      if (url.pathname === "/api/storage/status") {
        const first = storageCalls++ === 0;
        await (first ? storageFirstGate : storageRefreshGate).ready;
        return route.fulfill({ json: fixtureStorage(first ? 128 : 144) });
      }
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
    const nav = page.locator("nav.vs-tabs");
    await nav.waitFor();
    assert.equal(new URL(page.url()).pathname, "/chat");
    for (const path of ["/chat", "/companion", "/more"]) await nav.locator('a[href="' + path + '"]').waitFor();
    assert.equal(await nav.getByRole("link").count(), 3);
    assert.equal(await page.locator('a[href="/home"],a[href="/home/"]').count(), 0);
    await page.getByText(sample, { exact: true }).waitFor();
    await page.getByText(reply, { exact: true }).waitFor();
    assert.equal(await page.locator("[data-fresh-chat-message]").count(), 0);
    await fit(page);
    await snap(page, "vivian-a55-chat");

    await page.getByRole("button").and(page.locator('[aria-controls="vivian-navigation"]')).click();
    const drawer = page.locator(".vs-drawer-panel");
    await drawer.getByRole("button", { name: "ตั้งค่า", exact: true }).waitFor();
    assert.equal(await drawer.getByText("ลองคุยกับ Vivian").count(), 0);
    assert.equal(await drawer.getByRole("button", { name: /^(Home|หน้าแรก)$/u }).count(), 0);
    await snap(page, "vivian-a55-drawer");
    await page.keyboard.press("Escape");
    await page.getByRole("log").getByText(sample, { exact: true }).waitFor();

    const input = page.locator(".vs-composer input:not([type=file]), .vs-composer textarea").last();
    await input.fill("...");
    // The native Android keyboard makes this same portrait layout short while
    // the composer has focus. An actual touch must not blur/reflow it first.
    await page.setViewportSize({ width: 384, height: 512 });
    await nav.waitFor({ state: "hidden" });
    assert.equal(await input.evaluate((node) => {
      node.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, isComposing: true }));
      node.form.requestSubmit();
      return node.value;
    }), "...");
    assert.equal(calls.length, 0);
    await page.evaluate(() => {
      document.addEventListener("pointerdown", (event) => {
        const button = event.target.closest?.(".vs-composer button[type=submit]");
        if (!button) return;
        window.__sendPress = {
          type: event.pointerType,
          focus: button.form.contains(document.activeElement),
          cancelled: event.defaultPrevented,
        };
      });
    });
    const send = page.locator(".vs-composer form button[type=submit]");
    await send.tap();
    assert.deepEqual(await page.evaluate(() => window.__sendPress), { type: "touch", focus: true, cancelled: true });
    await page.setViewportSize({ width: 384, height: 832 });
    try {
      const typing = page.locator(".vivian-chat-typing");
      await typing.waitFor();
      assert.equal(await typing.count(), 1);
      assert.equal(await page.getByRole("status").filter({ hasText: /^Vivian กำลังพิมพ์…$/ }).count(), 1);
      assert.equal(await typing.locator(".vivian-loading-dots i").first().evaluate((node) => getComputedStyle(node).animationName), "none");
      assert.equal(await page.getByRole("log").getByText("...", { exact: true }).count(), 1);
      assert.equal(calls.length, 1);
      await page.getByRole("button").and(page.locator('[aria-controls="vivian-navigation"]')).click();
      assert.equal(await drawer.getByRole("button", { name: "เพิ่มเติม", exact: true }).isEnabled(), true);
      await page.keyboard.press("Escape");
      await page.locator(".vs-drawer[aria-hidden=true][inert]").waitFor({ state: "attached" });
    } finally { busyGate.release(); }
    await page.getByRole("alert").filter({ hasText: busyNotice }).waitFor();
    assert.equal(await page.locator(".vivian-chat-typing").count(), 0);
    assert.equal(await page.getByRole("log").getByText("...", { exact: true }).count(), 1);
    assert.equal(calls.length, 1);
    await snap(page, "vivian-a55-chat-upstream-busy");

    await input.fill("ทดสอบส่งข้อความจากจอ A55");
    await page.getByRole("button", { name: "ส่งข้อความ", exact: true }).click();
    await page.getByText("ตอบจากพรีวิวทดสอบเท่านั้น", { exact: true }).waitFor();
    assert.equal(calls.length, 2);
    await page.getByRole("alert").filter({ hasText: busyNotice }).waitFor({ state: "hidden" });

    await nav.locator('a[href="/more"]').click();
    await page.waitForURL("**/more");
    await fit(page);
    const cards = page.locator(".vs-card");
    await cards.nth(7).waitFor();
    assert.equal(await cards.count(), 8);
    assert.equal(await cards.getByText("ประวัติแชต", { exact: true }).count(), 0);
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
    await cards.locator(".vs-card-pin").waitFor();
    assert.match(await cards.filter({ has: page.locator(".vs-card-pin") }).textContent(), /เสียงพูด/);
    const start = page.getByRole("button", { name: "โทรหา Vivian" });
    await start.click();
    const call = page.getByRole("dialog").and(page.locator(".call-screen"));
    await call.getByRole("button", { name: "เริ่มสาย", exact: true }).waitFor();
    assert.equal(new URL(page.url()).pathname, "/more");
    await call.getByRole("button").and(call.locator(".call-minimize")).click();
    await call.waitFor({ state: "hidden" });
    await cards.filter({ hasText: "สไตล์การคุย" }).click();
    await page.waitForURL("**/setting?section=personality");
    await page.getByRole("textbox", { name: "ปรับนิสัยและสไตล์การคุยของ Vivian" }).waitFor();
    await nav.locator('a[href="/more"]').click();
    await page.waitForURL("**/more");
    const settingsButton = page.locator(".vs-header button").filter({ has: page.locator("svg.lucide-settings") });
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

    const tier = page.locator(".tier-settings-card");
    await tier.getByText("รอข้อมูล", { exact: true }).waitFor();
    assert.equal(await tier.locator(".tier-settings-actions").count(), 0);
    const tierSlotBefore = await tier.locator(".vivian-tier-badge-slot").boundingBox();
    assert.ok(tierSlotBefore);
    serveSelectedTier = true;
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await tier.getByText("Selected", { exact: true }).waitFor();
    const tierSlotAfter = await tier.locator(".vivian-tier-badge-slot").boundingBox();
    assert.ok(tierSlotAfter);
    assert.ok(Math.abs(tierSlotAfter.width - tierSlotBefore.width) <= 0.5);
    assert.equal(await tier.locator(".tier-settings-actions").count(), 0);
    serveSelectedTier = false;

    await page.goto(new URL("/setting?panel=status", base).toString());
    const storage = page.locator("dialog.settings-storage-sheet[open]");
    const storageFooter = storage.locator(".settings-storage-footer");
    let storageFooterBefore;
    try {
      await storage.getByRole("status").getByText("กำลังตรวจสอบพื้นที่จัดเก็บ…", { exact: true }).waitFor();
      assert.equal(await storage.locator(".vivian-storage-measurements[aria-busy=true] .vivian-storage-skeleton").count(), 1);
      assert.equal(await storage.locator(".settings-storage-sheet-head button").isEnabled(), true);
      storageFooterBefore = await storageFooter.boundingBox();
      assert.ok(storageFooterBefore);
      await fit(page);
    } finally { storageFirstGate.release(); }
    await storage.getByText(/128 MiB/).waitFor();
    const storageFooterAfter = await storageFooter.boundingBox();
    assert.ok(storageFooterAfter);
    assert.ok(Math.abs(storageFooterAfter.y - storageFooterBefore.y) < 8,
      `Storage footer moved ${storageFooterAfter.y - storageFooterBefore.y}px`);
    try {
      await page.evaluate(() => window.dispatchEvent(new Event("vivian-storage-changed")));
      await page.waitForFunction(() => document.querySelector(".settings-storage-footer button")?.disabled);
      assert.equal(await storage.getByText(/128 MiB/).isVisible(), true);
      assert.equal(await storage.locator(".vivian-storage-skeleton").count(), 0);
      assert.equal(await storage.locator(".settings-storage-sheet-head button").isEnabled(), true);
    } finally { storageRefreshGate.release(); }
    await storage.getByText(/144 MiB/).waitFor();
    await storage.locator(".settings-storage-sheet-head button").click();
    await storage.waitFor({ state: "hidden" });

    serveAvatar = true;
    const modelRequested = page.waitForRequest((request) => new URL(request.url()).pathname === `/api/models/${fixtureAvatar.id}`);
    await page.locator("nav.vs-tabs").locator('a[href="/companion"]').click();
    await page.waitForURL("**/companion");
    try {
      const model = page.locator(".companion-stage .vivian-model-loading");
      await model.waitFor();
      assert.match(await model.textContent(), /Live2D/);
      assert.equal(await model.evaluate((node) => getComputedStyle(node).pointerEvents), "none");
      assert.equal(await page.locator(".companion-stage .scene-layer").first().isVisible(), true);
      assert.equal(await page.locator(".companion-stage canvas").isVisible(), true);
      assert.equal(await page.locator("nav.vs-tabs").isVisible(), true);
      await page.getByRole("button").and(page.locator('[aria-controls="vivian-navigation"]')).click();
      await drawer.getByRole("button", { name: "แชต", exact: true }).waitFor();
      await page.keyboard.press("Escape");
      await modelRequested;
      await fit(page);
    } finally { modelGate.release(); }
    await page.locator(".vivian-model-loading").waitFor({ state: "hidden" });

    const signedOut = await browser.newContext({ serviceWorkers: "block" });
    await signedOut.route("**/*", (route) => {
      const url = new URL(route.request().url());
      if (url.origin !== base.origin) return route.abort();
      if (url.pathname.startsWith("/api/")) return route.fulfill({ status: 503, json: { error: "Signed-out fixture" } });
      return route.continue();
    });
    await signedOut.addInitScript(() => {
      if (location.pathname !== "/companion") return;
      new MutationObserver(() => {
        if (document.querySelector(".companion-stage")) sessionStorage.setItem("fixture-private-flash", "yes");
      }).observe(document, { childList: true, subtree: true });
    });
    try {
      const signIn = await signedOut.newPage();
      await signIn.goto(new URL("/companion", base).toString());
      await signIn.waitForURL("**/login", { timeout: 15_000 });
      assert.equal(await signIn.evaluate(() => sessionStorage.getItem("fixture-private-flash")), null);
    } finally { await signedOut.close(); }
  } finally {
    await browser.close();
  }
});
