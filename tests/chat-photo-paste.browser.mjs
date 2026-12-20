import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { test } from "node:test";
import { chromium, webkit } from "playwright";
import sharp from "sharp";

const base = new URL(process.env.VIVIAN_TEST_BASE);
assert.ok((base.protocol === "http:" && base.hostname === "127.0.0.1") ||
  (process.env.VIVIAN_TEST_PROD === "1" && base.origin === "https://vivianlabs.vercel.app"));
assert.equal(base.pathname, "/");
const draft = "ข้อความเดิมที่พิมพ์ไว้";
const pastedText = " และข้อความที่วาง";
const copyFallback = "https://paste-fallback.invalid/only-a-fallback";
const photoFile = async (name, width, height) => ({
  name, type: "image/png", data: (await sharp({ create: { width, height, channels: 3, background: "#edaccc" } }).png().toBuffer()).toString("base64"),
});
const first = await photoFile("synthetic-clipboard.png", 1960, 980);
const second = await photoFile("second-clipboard.png", 230, 400);

function dispatchPaste(target, fixture) {
  return target.evaluate((node, { files = [], text = "", html = "", filesOnly = false }) => {
    const clipboard = new DataTransfer();
    const actualFiles = files.map(({ name, type, data }) => new File([Uint8Array.from(atob(data), (byte) => byte.charCodeAt(0))], name, { type }));
    if (text) clipboard.setData("text/plain", text);
    if (html) clipboard.setData("text/html", html);
    for (const file of actualFiles) clipboard.items.add(file);
    const event = new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData: clipboard });
    if (filesOnly) Object.defineProperty(event, "clipboardData", { value: { items: [], files: actualFiles } });
    return !node.dispatchEvent(event);
  }, fixture);
}

test("Only an actual pasted photo is claimed by the composer; text stays native and nothing auto-sends", { timeout: 44_000 }, async () => {
  const ipad = process.env.VIVIAN_TEST_ENGINE === "webkit";
  const executablePath = process.env.VIVIAN_TEST_BROWSER;
  const browser = ipad ? await webkit.launch() : await chromium.launch({
    headless: true, ...(executablePath ? { executablePath } : existsSync(chromium.executablePath()) ? {} : { channel: "chrome" }),
  });
  try {
    const context = await browser.newContext({
      viewport: ipad ? { width: 820, height: 1180 } : { width: 384, height: 832 },
      isMobile: true, hasTouch: true, deviceScaleFactor: 2, reducedMotion: "reduce", serviceWorkers: "block",
    });
    const posts = [], archived = [], fallbackRequests = [];
    await context.route("**/*", async (route) => {
      const request = route.request(), url = new URL(request.url()), method = request.method();
      if (url.hostname === "paste-fallback.invalid") fallbackRequests.push(url.href);
      if (url.origin !== base.origin) return route.abort();
      if (!url.pathname.startsWith("/api/")) return method === "GET" ? route.continue() : route.abort();
      if (url.pathname === "/api/chat" && method === "POST") {
        posts.push(request.postDataJSON());
        return route.fulfill({ json: { text: "ตอบรูปที่วางแล้ว", historySaved: false } });
      }
      if (url.pathname === "/api/conversations" && method === "PUT") {
        archived.push(request.postDataJSON());
        return route.fulfill({ json: { ok: true } });
      }
      if (method !== "GET") return route.abort();
      if (url.pathname === "/api/conversations") return route.fulfill({ json: { conversations: [], messages: [], nextOffset: null, nextCursor: null } });
      if (url.pathname === "/api/voice/preferences") return route.fulfill({ json: { speechLanguage: "th" } });
      return route.fulfill({ status: 503, json: { error: "Not part of the clipboard fixture" } });
    });
    await context.addInitScript(() => localStorage.setItem("vivian_auth_token", "paste-photo-test-only"));
    const page = await context.newPage();
    page.setDefaultTimeout(10_000);
    const jsErrors = [];
    page.on("pageerror", (error) => jsErrors.push(error.message));
    await page.goto(new URL("/chat", base).href);
    const field = page.locator(".vs-composer input:not([type=file])");
    const preview = page.getByRole("img", { name: "ตัวอย่างรูปแนบ", exact: true });
    const log = page.getByRole("log");
    await field.fill(draft);

    // A synthetic paste has no browser default action, so verify that default
    // is allowed, then exercise the input event ordinary browser paste emits.
    assert.equal(await dispatchPaste(field, { text: pastedText }), false);
    await field.evaluate((input) => input.setSelectionRange(input.value.length, input.value.length));
    await page.keyboard.insertText(pastedText);
    const caption = draft + pastedText;
    assert.equal(await field.inputValue(), caption);
    assert.equal(await preview.count(), 0);
    assert.equal(await dispatchPaste(log, { files: [first] }), false, "there is no document-level clipboard capture");
    assert.equal(await dispatchPaste(field, { text: copyFallback, html: '<img src="' + copyFallback + '">' }), false);
    assert.equal(await dispatchPaste(field, {
      files: [{ name: "not-a-photo.pdf", type: "application/pdf", data: "JVBERg==" }], text: "still native",
    }), false);
    assert.equal(await preview.count(), 0);

    // A screenshot plus rich/text alternatives should attach one image, keep
    // the selection/caption, and never request the copied website's image URL.
    await field.selectText();
    assert.equal(await dispatchPaste(field, {
      files: [first, second], text: copyFallback, html: '<img src="' + copyFallback + '">',
    }), true);
    await preview.waitFor();
    await page.waitForFunction(() => document.querySelector("[data-chat-photo-draft] img")?.naturalWidth === 1600);
    assert.equal(await field.inputValue(), caption);
    assert.equal(await preview.count(), 1);
    assert.equal(posts.length, 0);
    assert.deepEqual(fallbackRequests, []);

    await page.getByRole("button", { name: "ส่งข้อความ", exact: true }).tap();
    await log.getByText("ตอบรูปที่วางแล้ว", { exact: true }).waitFor();
    assert.equal(posts.length, 1, "the user must send, once");
    assert.equal(posts[0].messages.at(-1).content, caption);
    const encoded = posts[0].image;
    assert.match(encoded, /^data:image\/jpeg;base64,/);
    const metadata = await sharp(Buffer.from(encoded.split(",").at(-1), "base64")).metadata();
    assert.deepEqual([metadata.width, metadata.height], [1600, 800]);
    await log.locator("[data-chat-photo-sent]").waitFor();
    assert.doesNotMatch(await page.evaluate(() => JSON.stringify({ ...sessionStorage, ...localStorage })), /data:image\//);
    assert.doesNotMatch(JSON.stringify(archived), /data:image\//);

    // Also cover the WebKit FileList-only shape. The new photo stays unsent.
    await field.focus();
    assert.equal(await dispatchPaste(field, { files: [second], filesOnly: true }), true);
    await preview.waitFor();
    await page.waitForFunction(() => document.querySelector("[data-chat-photo-draft] img")?.naturalWidth === 230);
    assert.equal(await field.inputValue(), "");
    assert.equal(posts.length, 1);
    await page.getByRole("button", { name: "เอารูปออก", exact: true }).tap();
    await preview.waitFor({ state: "hidden" });
    assert.deepEqual(jsErrors, []);
  } finally {
    await browser.close();
  }
});
