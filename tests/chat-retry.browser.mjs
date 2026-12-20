import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { test } from "node:test";
import { chromium } from "playwright";

const base = new URL(process.env.VIVIAN_TEST_BASE);
assert.ok((base.protocol === "http:" && base.hostname === "127.0.0.1") || (process.env.VIVIAN_TEST_PROD === "1" && base.origin === "https://vivianlabs.vercel.app"), "Use loopback or explicitly opt in to the canonical Vivian production origin.");
const ndjson = (status, data) => ({
  contentType: "application/x-ndjson",
  body: JSON.stringify({ event: "reply", status, data }) + "\n",
});

test("A55 reuses the failed turn without retyping and reconciles interrupted delivery read-only", async () => {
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
    const posts = [];
    const lookups = [];
    const fixtures = { first: "ลองตอบข้อความเดิม", check: "ข้อความที่หลุดกลางทาง", quota: "ข้อความเกินโควตา" };
    let releaseRetry;
    const retryReply = new Promise((resolve) => { releaseRetry = resolve; });
    await context.route("**/*", async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.origin !== base.origin) return route.abort();
      if (!url.pathname.startsWith("/api/")) return request.method() === "GET" ? route.continue() : route.abort();
      if (url.pathname === "/api/chat" && request.method() === "POST") {
        const body = request.postDataJSON();
        posts.push(body);
        const text = body.messages.at(-1).content;
        if (text === fixtures.first) {
          if (posts.length === 1) return route.fulfill(ndjson(503, { code: "CHAT_UPSTREAM_BUSY", canRetry: true, retryAfterSeconds: 2 }));
          await retryReply;
          return route.fulfill(ndjson(200, { text: "คำตอบหลังลองอีกครั้ง", historySaved: true }));
        }
        if (text === fixtures.check) return route.fulfill({ contentType: "application/x-ndjson", body: '{"event":"first_token","provider":"fixture"}\n' });
        if (text === fixtures.quota) return route.fulfill({ status: 403, json: { code: "QUOTA_EXCEEDED" } });
      }
      if (url.pathname === "/api/conversations") {
        if (request.method() === "PUT") return route.fulfill({ json: { ok: true } });
        if (request.method() !== "GET") return route.abort();
        if (url.searchParams.has("reply")) {
          lookups.push(Object.fromEntries(url.searchParams));
          return route.fulfill({ json: { reply: lookups.length === 1 ? null : {
            id: posts[2].assistantMessageId, from: "vivian", text: "คำตอบเดิมที่ซิงก์แล้ว", synced: true,
            timestamp: new Date().toISOString(),
          } } });
        }
        return route.fulfill({ json: { conversations: [], messages: [], nextOffset: null, nextCursor: null } });
      }
      if (url.pathname === "/api/voice/preferences" && request.method() === "GET") return route.fulfill({ json: { speechLanguage: "th" } });
      return route.abort();
    });
    await context.addInitScript(() => localStorage.setItem("vivian_auth_token", "a55-reply-local-only"));
    const page = await context.newPage();
    await page.goto(new URL("/chat", base).href);
    const input = page.locator(".vs-composer input:not([type=file])");
    const send = page.getByRole("button", { name: "ส่งข้อความ", exact: true });
    const submit = async (text) => { await input.fill(text); await send.tap(); };
    const retry = page.getByRole("button", { name: "ลองตอบใหม่", exact: true });
    const check = page.getByRole("button", { name: "เช็กคำตอบเดิม", exact: true });
    const log = page.getByRole("log");

    await submit(fixtures.first);
    await retry.waitFor({ state: "visible" });
    assert.equal(await retry.isEnabled(), false);
    assert.equal(await log.getByText(fixtures.first, { exact: true }).count(), 1);
    assert.equal(posts.length, 1);
    await input.fill("ร่างข้อความที่ต้องเก็บ");
    try {
      await retry.tap();
      await page.getByRole("status").filter({ hasText: "Vivian กำลังพิมพ์…" }).waitFor();
      assert.equal(await retry.count(), 0);
      assert.equal(await send.isEnabled(), false);
      assert.equal(await input.inputValue(), "ร่างข้อความที่ต้องเก็บ");
      assert.equal(posts.length, 2);
      assert.equal(posts[1].conversationId, posts[0].conversationId);
      assert.equal(posts[1].userMessageId, posts[0].userMessageId);
      assert.equal(posts[1].assistantMessageId, posts[0].assistantMessageId);
      assert.deepEqual(posts[1].messages, posts[0].messages);
    } finally { releaseRetry(); }
    await log.getByText("คำตอบหลังลองอีกครั้ง", { exact: true }).waitFor();
    assert.equal(await log.getByText(fixtures.first, { exact: true }).count(), 1);
    assert.equal(await log.getByText("คำตอบหลังลองอีกครั้ง", { exact: true }).count(), 1);
    assert.equal(await input.inputValue(), "ร่างข้อความที่ต้องเก็บ");

    await submit(fixtures.check);
    await check.waitFor();
    assert.equal(await retry.count(), 0);
    await check.tap();
    await page.getByRole("alert").filter({ hasText: "ยังไม่เจอคำตอบเดิม" }).waitFor();
    await check.tap();
    await log.getByText("คำตอบเดิมที่ซิงก์แล้ว", { exact: true }).waitFor();
    assert.deepEqual(lookups, Array.from({ length: 2 }, () => ({ id: posts[2].conversationId, reply: posts[2].assistantMessageId })));
    assert.equal(posts.length, 3);
    assert.equal(await log.getByText(fixtures.check, { exact: true }).count(), 1);

    await submit(fixtures.quota);
    await page.getByRole("alert").filter({ hasText: "โควตาแชตวันนี้หมดแล้ว" }).waitFor();
    assert.equal(await retry.count(), 0);
    assert.equal(await check.count(), 0);
    assert.equal(posts.length, 4);
  } finally { await browser.close(); }
});
