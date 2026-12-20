import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { test } from "node:test";
import { chromium, webkit } from "playwright";
import sharp from "sharp";

const base = new URL(process.env.VIVIAN_TEST_BASE);
assert.ok((base.protocol === "http:" && base.hostname === "127.0.0.1") ||
  (process.env.VIVIAN_TEST_PROD === "1" && base.origin === "https://vivianlabs.vercel.app"));
assert.equal(base.pathname, "/");
const id = "b4c0201d-84ed-40b9-b370-f501d3e9ab70";
const profile = { displayName: "Photo QA", relationship: "close_friend", onboarded: true };
const genId = (suffix) => "1cab6bed-bad1-4917-a344-" + String(suffix).padStart(12, "0");
const seed = {
  id, title: "Photo fixture thread", updatedAt: Date.now(), cloud: true,
  messages: [
    { id: genId(1), from: "me", text: "Old fixture question", synced: true, timestamp: "2026-02-01T00:00:00.000Z" },
    { id: genId(2), from: "vivian", text: "Old fixture answer", synced: true, timestamp: "2026-02-01T00:00:01.000Z" },
  ],
};
const caption = "รูปทดสอบสังเคราะห์นี้";
const localDraft = "ร่างนี้ไม่ควรหาย";
const sentPhotoLabel = "[ส่งรูป]";
const retryReply = "ตอบรูปเดิมแล้ว";
const imageOnlyReply = "ตอบเฉพาะรูปแล้ว";
const textOnly = "ข้อความถัดไปไม่แนบรูป";
const textOnlyReply = "ตอบข้อความล้วนแล้ว";
const packet = (status, data) => ({
  contentType: "application/x-ndjson",
  body: JSON.stringify({ event: "reply", status, data }) + "\n",
});
const realPixels = (selector) => page => page.locator(selector).evaluate((image) => [image.naturalWidth, image.naturalHeight]);
const img = await sharp({ create: { width: 2400, height: 1320, channels: 3, background: "#ffbbc4" } }).png().toBuffer();
const photo = { name: "generated-test-photo.png", mimeType: "image/png", buffer: img };
const fakePng = { name: "not-a-photo.png", mimeType: "image/png", buffer: Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'></svg>") };
const fakeHeic = Buffer.alloc(40);
fakeHeic.writeUInt32BE(24); fakeHeic.write("ftypheic", 4); fakeHeic.write("heic", 16);

test("Pick, remove, and send photos without leaking bytes to history or another turn", { timeout: 62_000 }, async () => {
  const ipad = process.env.VIVIAN_TEST_ENGINE === "webkit";
  const executablePath = process.env.VIVIAN_TEST_BROWSER;
  const browser = ipad ? await webkit.launch() : await chromium.launch({
    headless: true,
    ...(executablePath ? { executablePath } : existsSync(chromium.executablePath()) ? {} : { channel: "chrome" }),
  });
  try {
    const context = await browser.newContext({
      viewport: ipad ? { width: 820, height: 1180 } : { width: 384, height: 832 },
      isMobile: true, hasTouch: true, deviceScaleFactor: 2, reducedMotion: "reduce", serviceWorkers: "block",
    });
    const posts = [], writes = [];
    const archive = new Map(seed.messages.map((m) => [m.id, m]));
    await context.route("**/*", async (route) => {
      const request = route.request(), url = new URL(request.url()), method = request.method();
      if (url.origin !== base.origin) return route.abort();
      if (!url.pathname.startsWith("/api/")) return method === "GET" ? route.continue() : route.abort();
      if (url.pathname === "/api/chat" && method === "POST") {
        posts.push(request.postDataJSON());
        if (posts.length === 1) return route.fulfill(packet(503, { code: "CHAT_UPSTREAM_BUSY", canRetry: true }));
        if (posts.length === 5) return route.fulfill({ status: 413, contentType: "text/plain", body: "Fixture photo request too large" });
        return route.fulfill(packet(200, {
          text: posts.length === 2 ? retryReply : posts.length === 3 ? imageOnlyReply : textOnlyReply,
          historySaved: false,
        }));
      }
      if (url.pathname === "/api/conversations" && method === "PUT") {
        const body = request.postDataJSON();
        writes.push(body);
        for (const message of body.messages) archive.set(message.id, { ...message, synced: true });
        return route.fulfill({ json: { ok: true } });
      }
      if (method !== "GET") return route.abort();
      if (url.pathname === "/api/conversations") return route.fulfill({ json: url.searchParams.has("id")
        ? { messages: [...archive.values()], nextCursor: null }
        : { conversations: [{ ...seed, messages: [] }], nextOffset: null } });
      if (url.pathname === "/api/account") return route.fulfill({ json: { user: { id: "photo-qa", email: "photo@example.test" }, tier: "free", storage: { usedBytes: 0, limitBytes: null }, userProfile: profile, capabilities: { canUseCloudModels: false, canUseCloudScenes: false, canViewSharedModels: false } } });
      if (url.pathname === "/api/user-profile") return route.fulfill({ json: { userId: "photo-qa", profile } });
      if (url.pathname === "/api/voice/preferences") return route.fulfill({ json: { speechLanguage: "th" } });
      if (url.pathname === "/api/models") return route.fulfill({ json: { userId: "photo-qa", tier: "free", cloudAllowed: false, models: [], usage: null, preference: null } });
      if (url.pathname === "/api/scenes") return route.fulfill({ json: { scenes: [], preferences: { autoScene: false, activeSceneId: null, preset: "day", revision: "fixture" } } });
      return route.fulfill({ status: 503, json: { error: "Not part of photo fixture" } });
    });
    await context.addInitScript((history) => {
      if (!localStorage.getItem("vivian_auth_token")) localStorage.setItem("vivian_auth_token", "photo-fixture-only");
      if (!localStorage.getItem("photo-fixture-initialized")) {
        localStorage.setItem("vivian-active-conversation", history.id);
        localStorage.setItem("vivian-conversations-v1", JSON.stringify([history]));
        localStorage.setItem("photo-fixture-initialized", "1");
      }
    }, seed);

    const page = await context.newPage();
    page.setDefaultTimeout(12_000);
    const jsErrors = [];
    page.on("pageerror", (error) => jsErrors.push(error.message));
    await page.goto(new URL("/chat", base).href);
    const log = page.getByRole("log");
    const field = page.locator(".vs-composer input:not([type=file])");
    const picker = page.getByRole("button", { name: "แนบรูป", exact: true });
    const native = page.locator("[data-chat-photo-input]");
    const preview = page.getByRole("img", { name: "ตัวอย่างรูปแนบ", exact: true });
    const send = page.getByRole("button", { name: "ส่งข้อความ", exact: true });
    const retry = page.getByRole("button", { name: "ลองตอบใหม่", exact: true });
    const nav = page.getByRole("navigation", { name: "Main", exact: true });
    const sent = log.locator("[data-chat-photo-sent]");
    const switchTo = async (name) => {
      if (await field.count()) await field.evaluate((input) => input.blur());
      await nav.getByRole("link", { name, exact: true }).tap();
      await page.waitForURL("**/" + name.toLowerCase());
    };
    await field.fill(caption);

    // Use the actual picker once, rather than only injecting files into the form.
    if (ipad) {
      // Check an actual focused-field touch reaches its native input once. The
      // Windows-hosted WebKit harness cannot drive an iPad photo library.
      await native.evaluate((input) => {
        input.addEventListener("click", () => {
          input.dataset.pickerCalls = String(Number(input.dataset.pickerCalls ?? "0") + 1);
        });
      });
      await picker.tap();
      await page.waitForFunction(() => document.querySelector("[data-chat-photo-input]")?.dataset.pickerCalls === "1");
      await native.setInputFiles(photo);
      assert.equal(await native.getAttribute("data-picker-calls"), "1");
    } else {
      const fileChooser = page.waitForEvent("filechooser");
      await picker.tap();
      await (await fileChooser).setFiles(photo);
    }
    await preview.waitFor();
    await page.waitForFunction(() => Boolean(document.querySelector("[data-chat-photo-draft] img")?.naturalWidth));
    assert.deepEqual(await realPixels("[data-chat-photo-draft] img")(page), [1600, 880]);
    assert.equal(await field.inputValue(), caption);
    await page.getByRole("button", { name: "เอารูปออก", exact: true }).tap();
    await preview.waitFor({ state: "hidden" });
    assert.equal(await field.inputValue(), caption);
    assert.equal(posts.length, 0);

    await native.setInputFiles(fakePng);
    await page.getByRole("alert").filter({ hasText: "เลือกรูป JPG, PNG หรือ WebP" }).waitFor();
    await native.setInputFiles({ name: "bad-apple.heic", mimeType: "image/heic", buffer: fakeHeic });
    await page.getByRole("alert").filter({ hasText: "เปิดรูป HEIC ไม่ได้" }).waitFor();
    assert.equal(await field.inputValue(), caption);
    await native.setInputFiles(photo);
    await preview.waitFor();
    await switchTo("Companion");
    await switchTo("Chat");
    await preview.waitFor();
    assert.equal(await field.inputValue(), caption);
    assert.equal(posts.length, 0);

    await field.focus();
    assert.equal(await field.evaluate((input) => {
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, isComposing: true }));
      input.form.requestSubmit();
      return input.value;
    }), caption);
    assert.equal(posts.length, 0);
    await send.tap();
    await retry.waitFor();
    await sent.first().waitFor();
    assert.equal(await log.getByText(caption, { exact: true }).count(), 1);
    assert.equal(posts.length, 1);
    const data = posts[0].image;
    assert.match(data, /^data:image\/jpeg;base64,/);
    const bytes = Buffer.from(data.split(",").at(-1), "base64");
    assert.ok(bytes.length > 0 && bytes.length <= 1.5 * 1024 * 1024);
    const metadata = await sharp(bytes).metadata();
    assert.deepEqual([metadata.width, metadata.height, metadata.format], [1600, 880, "jpeg"]);
    assert.equal(metadata.exif, undefined);
    await field.fill(localDraft);
    await retry.tap();
    await log.getByText(retryReply, { exact: true }).waitFor();
    assert.equal(await field.inputValue(), localDraft);
    assert.equal(await log.getByText(caption, { exact: true }).count(), 1);
    assert.equal(posts.length, 2);
    assert.deepEqual(posts[1], posts[0], "retry keeps the same IDs, caption, context and exact image bytes");

    await field.fill("");
    await native.setInputFiles(photo);
    await preview.waitFor();
    await page.getByRole("button", { name: "ส่งรูป", exact: true }).tap();
    await log.getByText(imageOnlyReply, { exact: true }).waitFor();
    assert.equal(posts.length, 3);
    assert.equal(posts[2].messages.at(-1).content, sentPhotoLabel);
    assert.equal(await sent.count(), 2);
    assert.equal(await log.getByText(sentPhotoLabel, { exact: true }).count(), 0);

    const archiveWrite = page.waitForResponse((response) => response.url().includes("/api/conversations") && response.request().method() === "PUT");
    await field.fill(textOnly);
    await send.tap();
    await log.getByText(textOnlyReply, { exact: true }).waitFor();
    assert.equal(posts.length, 4);
    assert.equal("image" in posts[3], false);
    assert.doesNotMatch(JSON.stringify(posts[3]), /data:image\//);
    await archiveWrite;
    assert.ok(writes.length > 0);
    assert.doesNotMatch(JSON.stringify(writes), /data:image\//);
    const storage = await page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }));
    assert.doesNotMatch(storage, /data:image\//);

    await native.setInputFiles(photo);
    await preview.waitFor();
    await page.getByRole("button", { name: "ส่งรูป", exact: true }).tap();
    await page.getByRole("alert").filter({ hasText: "ลองเลือกรูปอื่นหรือรูปที่เล็กกว่า" }).waitFor();
    assert.equal(await retry.count(), 0);
    assert.equal(posts.length, 5);

    await switchTo("Companion");
    await switchTo("Chat");
    await sent.nth(2).waitFor();
    assert.equal(await sent.count(), 3);
    await switchTo("Companion");
    await page.evaluate(() => localStorage.setItem("vivian_auth_token", "different-fixture-account"));
    await switchTo("Chat");
    await log.getByText(caption, { exact: true }).waitFor();
    assert.equal(await sent.count(), 0);
    await page.reload();
    await log.getByText(caption, { exact: true }).waitFor();
    assert.equal(await sent.count(), 0);
    assert.deepEqual(jsErrors, []);
  } finally {
    await browser.close();
  }
});
