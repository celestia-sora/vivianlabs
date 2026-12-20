import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { test } from "node:test";
import { chromium, webkit } from "playwright";

const base = new URL(process.env.VIVIAN_TEST_BASE);
const production = process.env.VIVIAN_TEST_PROD === "1" && base.origin === "https://vivianlabs.vercel.app";
assert.ok((base.protocol === "http:" && base.hostname === "127.0.0.1") || production);
assert.equal(base.pathname, "/");
const threadId = "d068f2f7-0102-4adc-818b-1ca7a59ab401";
const otherId = "d068f2f7-0102-4adc-818b-1ca7a59ab402";
const idOf = (n) => `72ffd9f2-01ba-4b92-a9fe-${String(n).padStart(12, "0")}`;
const msg = (n, label) => ({
  id: idOf(n + 100), from: n % 2 ? "me" : "vivian", synced: true,
  timestamp: new Date(Date.UTC(2026, 3, 21, 1, n + 20)).toISOString(),
  text: label ?? ("Chat entry " + n + (n % 3 === 0 ? "\nA second line to vary the layout." : "")),
});
const threads = [
  { id: threadId, title: "Reading position fixture", updatedAt: 2, cloud: true, messages: Array.from({ length: 42 }, (_, i) => msg(i)) },
  { id: otherId, title: "Another chat fixture", updatedAt: 1, cloud: true, messages: Array.from({ length: 33 }, (_, i) => msg(i + 50)) },
];
const profile = { displayName: "Reading fixture", relationship: "close_friend", onboarded: true };
const selector = (message) => `[data-chat-message-id="${message.id}"]`;

async function bottom(page) {
  await page.waitForFunction(() => {
    const el = document.querySelector(".vs-chat");
    return el && el.scrollHeight > el.clientHeight + 150 && Math.abs(el.scrollHeight - el.clientHeight - el.scrollTop) < 4;
  });
}

async function moveTo(page, message, offset) {
  await page.locator(selector(message)).evaluate((row, y) => {
    const el = row.closest(".vs-chat");
    el.scrollTop += row.getBoundingClientRect().top - el.getBoundingClientRect().top - y;
  }, offset);
  await checkPosition(page, message, offset);
}

async function checkPosition(page, message, offset) {
  await page.waitForFunction(({ selector, offset }) => {
    const row = document.querySelector(selector);
    const timeline = row?.closest(".vs-chat");
    return timeline && Math.abs(row.getBoundingClientRect().top - timeline.getBoundingClientRect().top - offset) < 2;
  }, { selector: selector(message), offset }, { timeout: 6000 });
}

test("A55 Chat preserves a reading anchor across Companion, cloud refresh and browser history", { timeout: 65_000 }, async () => {
  const isWebKit = process.env.VIVIAN_TEST_ENGINE === "webkit";
  const executablePath = process.env.VIVIAN_TEST_BROWSER;
  const browser = isWebKit ? await webkit.launch() : await chromium.launch({
    headless: true,
    ...(executablePath ? { executablePath } : existsSync(chromium.executablePath()) ? {} : { channel: "chrome" }),
  });
  let releaseRefresh;
  try {
    const context = await browser.newContext({
      viewport: { width: 384, height: 832 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2,
      reducedMotion: "reduce", serviceWorkers: "block",
    });
    let cloud = threads;
    let waitForChatRefresh;
    await context.route("**/*", async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.origin !== base.origin) return route.abort();
      if (request.method() !== "GET") {
        // Mutations are never forwarded, even for an opt-in production run.
        return route.fulfill({ status: 503, json: { error: "Mutation blocked by fixture" } });
      }
      if (!url.pathname.startsWith("/api/")) return route.continue();
      switch (url.pathname) {
        case "/api/account": return route.fulfill({ json: { user: { id: "reading-fixture" }, userProfile: profile } });
        case "/api/user-profile": return route.fulfill({ json: { userId: "reading-fixture", profile } });
        case "/api/voice/preferences": return route.fulfill({ json: { speechLanguage: "th" } });
        case "/api/models": return route.fulfill({ json: { userId: "reading-fixture", models: [], preference: null } });
        case "/api/conversations": {
          const requestedId = url.searchParams.get("id");
          if (!requestedId) return route.fulfill({ json: { conversations: cloud.map((item) => ({ ...item, messages: [] })), nextOffset: null } });
          if (requestedId === threadId && request.headers().referer?.includes("/chat")) await waitForChatRefresh;
          return route.fulfill({ json: { messages: cloud.find((item) => item.id === requestedId)?.messages ?? [], nextCursor: null } });
        }
        default: return route.fulfill({ status: 503, json: { error: "Not part of the chat position fixture" } });
      }
    });
    await context.addInitScript(([id, history]) => {
      if (!localStorage.getItem("vivian_auth_token")) localStorage.setItem("vivian_auth_token", "reading-fixture-first");
      if (!localStorage.getItem("fixture-chat-position")) {
        localStorage.setItem("vivian-active-conversation", id);
        localStorage.setItem("vivian-conversations-v1", JSON.stringify(history));
        localStorage.setItem("fixture-chat-position", "true");
      }
    }, [threadId, threads]);
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    await page.goto(new URL("/chat", base).href);
    const nav = page.getByRole("navigation", { name: "Main", exact: true });
    const chat = nav.getByRole("link", { name: "Chat", exact: true });
    const companion = nav.getByRole("link", { name: "Companion", exact: true });
    const enterCompanion = async () => { await companion.tap(); await page.waitForURL("**/companion"); };
    const enterChat = async () => { await chat.tap(); await page.waitForURL("**/chat"); };
    const message = threads[0].messages[12];
    await bottom(page);
    await moveTo(page, message, -11);
    await enterCompanion();

    // New content joins both before and after the reader during the first
    // refresh on return. The first restore works without waiting for that GET.
    const cloudLatest = msg(44, "New reply from chat history sync");
    cloud = [{ ...threads[0], messages: [msg(-6, "An older synced reply"), ...threads[0].messages, cloudLatest] }, threads[1]];
    waitForChatRefresh = new Promise((resolve) => { releaseRefresh = resolve; });
    await enterChat();
    await checkPosition(page, message, -11);
    releaseRefresh();
    await page.locator(selector(cloudLatest)).waitFor();
    await checkPosition(page, message, -11);

    await enterCompanion();
    await page.goBack();
    await page.waitForURL("**/chat");
    await checkPosition(page, message, -11);

    const openThread = async (title) => {
      await page.getByRole("button", { name: "Open menu", exact: true }).tap();
      await page.locator(".vs-drawer-panel").getByRole("button", { name: new RegExp("^" + title) }).tap();
    };
    await openThread(threads[1].title);
    await page.locator(selector(threads[1].messages.at(-1))).waitFor();
    await bottom(page);
    await moveTo(page, threads[1].messages[9], -8);
    await openThread(threads[0].title);
    await checkPosition(page, message, -11);
    await openThread(threads[1].title);
    await checkPosition(page, threads[1].messages[9], -8);

    await enterCompanion();
    await page.evaluate(() => localStorage.setItem("vivian_auth_token", "reading-fixture-replacement"));
    await enterChat();
    await page.locator(selector(threads[1].messages.at(-1))).waitFor();
    await bottom(page);

    // An already-following reader stays with a reply arriving after mounting.
    const latest = msg(88, "New reply while following latest");
    cloud = [cloud[0], { ...threads[1], messages: [...threads[1].messages, latest] }];
    await page.evaluate(() => window.dispatchEvent(new Event("online")));
    await page.locator(selector(latest)).waitFor();
    await bottom(page);
  } finally {
    releaseRefresh?.();
    await browser.close();
  }
});
