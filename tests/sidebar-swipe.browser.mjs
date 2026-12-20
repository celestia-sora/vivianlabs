import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { test } from "node:test";
import { chromium } from "playwright";

// Disposable Chromium contexts only. A production smoke additionally requires an
// explicit flag; never forward API requests, WebSockets or writes to any host.
const base = new URL(process.env.VIVIAN_TEST_BASE);
assert.ok((base.protocol === "http:" && base.hostname === "127.0.0.1")
  || (process.env.VIVIAN_TEST_PROD === "1" && base.origin === "https://vivianlabs.vercel.app"));
assert.equal(base.pathname, "/");
const id = n => "9ede1a11-bd06-4437-a685-" + String(n).padStart(12, "0");
const handles = Array.from({ length: 28 }, (_, i) => {
  const updatedAt = Date.UTC(2026, 3, 15, 12, 0) - 60000 * i;
  return { id: id(i + 1), title: "QA chat " + String(i + 1).padStart(2, "0"), updatedAt, cloud: true,
    messages: [{ id: id(i + 101), text: "Synthetic message " + (i + 1), from: "me", synced: true, timestamp: new Date(updatedAt).toISOString() }] };
});
const profile = { displayName: "Gesture fixture", relationship: "close_friend", onboarded: true };
const delay = ms => new Promise(done => setTimeout(done, ms));

async function setup(t, { reducedMotion = "no-preference", desktop = false } = {}) {
  const browser = await chromium.launch({ headless: true,
    ...(process.env.VIVIAN_TEST_BROWSER ? { executablePath: process.env.VIVIAN_TEST_BROWSER }
      : existsSync(chromium.executablePath()) ? {} : { channel: "chrome" }) });
  t.after(() => browser.close());
  const context = await browser.newContext({
    viewport: desktop ? { width: 1440, height: 900 } : { width: 384, height: 832 },
    isMobile: !desktop, hasTouch: !desktop, reducedMotion, serviceWorkers: "block",
  });
  const writes = [];
  const deleted = [];
  const pending = new Map();
  let cloud = handles.slice();
  const settle = (thread, status) => {
    const entry = pending.get(thread.id);
    assert.ok(entry, "a pending DELETE exists for " + thread.title);
    if (status === 200) cloud = cloud.filter(c => c.id !== thread.id);
    return entry(status);
  };
  t.after(() => { for (const release of pending.values()) release(503); });
  await context.routeWebSocket("**/*", ws => ws.close());
  await context.route("**/*", async route => {
    const req = route.request(), url = new URL(req.url());
    if (url.origin !== base.origin) return route.abort();
    if (url.pathname === "/api/conversations" && req.method() === "DELETE") {
      const key = url.searchParams.get("id");
      deleted.push(key);
      const status = await new Promise(resolve => pending.set(key, resolve));
      pending.delete(key);
      return route.fulfill({ status, json: status === 200 ? { ok: true } : { error: "Fixture deletion failure." } }).catch(() => {});
    }
    if (req.method() !== "GET") {
      writes.push(req.method() + " " + url.pathname);
      return route.fulfill({ status: 503, json: { error: "Not allowed by gesture fixture" } });
    }
    if (url.pathname !== "/api" && !url.pathname.startsWith("/api/")) return route.continue();
    if (url.pathname === "/api/conversations") {
      const key = url.searchParams.get("id");
      return route.fulfill({ json: key ? { messages: cloud.find(c => c.id === key)?.messages ?? [], nextCursor: null }
        : { conversations: cloud.map(c => ({ ...c, messages: [] })), nextOffset: null } });
    }
    const responses = {
      "/api/account": { user: { id: "gesture-fixture" }, userProfile: profile },
      "/api/user-profile": { userId: "gesture-fixture", profile },
      "/api/voice/preferences": { speechLanguage: "th" },
      "/api/models": { userId: "gesture-fixture", models: [], preference: null },
    };
    return route.fulfill(Object.hasOwn(responses, url.pathname) ? { json: responses[url.pathname] }
      : { status: 503, json: { error: "Not part of fixture" } });
  });
  await context.addInitScript((history) => {
    // Record local pin writes in this synthetic page to detect double toggles
    // (pointerup plus compatibility click) even if final UI is briefly correct.
    window.__qaPins = [];
    const set = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      const result = set.call(this, key, value);
      if (this === localStorage && key === "vivian-pinned-chats") window.__qaPins.push(JSON.parse(value));
      return result;
    };
    if (!localStorage.getItem("fixture-seeded")) {
      localStorage.setItem("vivian_auth_token", "synthetic-gesture-token");
      localStorage.setItem("vivian-active-conversation", history[0].id);
      localStorage.setItem("vivian-conversations-v1", JSON.stringify(history));
      localStorage.setItem("fixture-seeded", "1");
    }
  }, handles);
  const page = await context.newPage();
  page.setDefaultTimeout(6500);
  await page.goto(new URL("/chat", base).href);
  const drawer = page.locator(".vs-drawer-panel");
  const menu = page.getByRole("button", { name: "Open menu", exact: true });
  const row = thread => drawer.locator('[data-chat-id="' + thread.id + '"]');
  const main = thread => row(thread).locator(".vs-chat-item");
  const action = (thread, verb) => row(thread).getByRole("button", { name: verb + " " + thread.title, exact: true });
  const active = () => page.evaluate(() => localStorage.getItem("vivian-active-conversation"));
  const waitActive = thread => page.waitForFunction(key => localStorage.getItem("vivian-active-conversation") === key, thread.id);
  if (!desktop) await menu.tap();
  await row(handles[1]).waitFor();
  const session = await context.newCDPSession(page);
  const send = (type, x, y) => session.send("Input.dispatchTouchEvent", {
    type, touchPoints: x == null ? [] : [{ id: 1, x: Math.round(x), y: Math.round(y) }],
  });
  const point = async (locator, fx = 0.5) => {
    // The drawer's opening spring can leave a laid-out row off-screen. Wait
    // for a real hit target just as Playwright.tap() does before raw CDP input.
    await locator.scrollIntoViewIfNeeded();
    await locator.evaluate((el, fx) => new Promise((resolve, reject) => {
      const start = performance.now(); let prev = null, stable = 0;
      function check() {
        const r = el.getBoundingClientRect(), x = r.x + r.width * fx, y = r.y + r.height / 2;
        if (el.contains(document.elementFromPoint(x, y)) && prev && Math.abs(prev.x - x) < .25 && Math.abs(prev.y - y) < .25) stable++;
        else stable = 0;
        if (stable >= 2) return resolve();
        if (performance.now() - start > 5000) return reject(new Error("Synthetic pointer target is not hit-testable/stable"));
        prev = { x, y }; requestAnimationFrame(check);
      }
      check();
    }), fx);
    const box = await locator.boundingBox();
    assert.ok(box);
    return { x: box.x + box.width * fx, y: box.y + box.height / 2 };
  };
  const drag = async (start, dx, dy) => {
    await send("touchStart", start.x, start.y);
    for (let n = 1; n <= 6; n++) {
      await send("touchMove", start.x + dx * n / 6, start.y + dy * n / 6);
      await delay(18);
    }
    await send("touchEnd");
  };
  const reveal = async thread => {
    await main(thread).scrollIntoViewIfNeeded();
    await drag(await point(main(thread), 0.78), -115, 1);
    await action(thread, "Hold to delete").waitFor();
    assert.equal(await row(thread).getAttribute("data-open"), "true");
    // A transforming foreground and a clip-path reveal do not change the
    // button's bounding box; wait until the Pin side of the tray is uncovered.
    await page.waitForFunction(key => {
      const el = document.querySelector('[data-chat-id="' + key + '"]');
      if (!el) return false;
      const face = el.querySelector(".vs-chat-item"), tray = el.querySelector(".vs-thread-actions");
      const pin = tray?.querySelector("button"), r = pin?.getBoundingClientRect();
      return r && Math.abs(face.getBoundingClientRect().right - tray.getBoundingClientRect().left) < 1 &&
        pin.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
    }, thread.id);
  };
  const naturalTap = async target => {
    const p = await point(target); await send("touchStart", p.x, p.y); await delay(55); await send("touchEnd");
  };
  return { page, drawer, row, main, action, menu, active, waitActive, point, drag, reveal, send, naturalTap, writes, deleted, pending, settle };
}

test("A55: scrolling and swiping never open a chat; revealed pin and unpin affect exactly one row", { timeout: 45_000 }, async t => {
  const f = await setup(t);
  const [active, item, other] = handles;
  assert.equal(await f.drawer.getByRole("button", { name: /^(Pin |Unpin |Hold to delete )/ }).count(), 0, "no always-on actions");
  const list = f.drawer.locator(".vs-drawer-list");
  const scrollBefore = await list.evaluate(el => el.scrollTop);
  await f.drag(await f.point(f.main(handles[5])), 3, -112);
  await f.page.waitForFunction(start => document.querySelector(".vs-drawer-list").scrollTop > start + 20, scrollBefore);
  assert.equal(await f.drawer.locator('[data-open="true"]').count(), 0, "vertical scroll never reveals actions");
  assert.equal(await f.active(), active.id);
  await f.reveal(item);
  await f.reveal(other);
  assert.equal(await f.drawer.locator('[data-open="true"]').count(), 1);
  await f.naturalTap(f.action(other, "Pin"));
  const pinned = () => f.page.evaluate(() => JSON.parse(localStorage.getItem("vivian-pinned-chats") || "[]"));
  await f.page.waitForFunction(key => JSON.parse(localStorage.getItem("vivian-pinned-chats") || "[]").includes(key), other.id);
  await delay(350); // allow the browser to deliver its delayed compatibility click
  assert.deepEqual(await f.page.evaluate(() => window.__qaPins), [[other.id]], "one tap, exactly one pin mutation");
  assert.deepEqual(await pinned(), [other.id]);
  assert.equal(await f.active(), active.id);
  assert.equal(await f.drawer.locator("[data-chat-id]").first().getAttribute("data-chat-id"), other.id);
  await f.page.reload();
  await f.menu.tap();
  await f.reveal(other);
  await f.naturalTap(f.action(other, "Unpin"));
  await f.page.waitForFunction(key => !JSON.parse(localStorage.getItem("vivian-pinned-chats") || "[]").includes(key), other.id);
  await delay(350);
  assert.deepEqual(await f.page.evaluate(() => window.__qaPins), [[]], "one tap, exactly one unpin mutation");
  assert.deepEqual(await pinned(), []);
  assert.equal(await f.active(), active.id, "Unpin cannot open another row");
  await f.main(item).tap();
  await f.waitActive(item);
  await f.page.getByText(item.messages[0].text, { exact: true }).first().waitFor();
  assert.deepEqual(f.deleted, []);
  assert.deepEqual(f.writes, []);
});

test("A55: only a completed hold deletes; requests are optimistic, single and reversible on failure", { timeout: 50_000 }, async t => {
  const f = await setup(t);
  const [active, doomed, restore] = handles;
  const del = item => f.action(item, "Hold to delete");
  await f.reveal(doomed);
  await del(doomed).tap();
  assert.deepEqual(f.deleted, []);
  assert.equal(await f.active(), active.id);
  const p = await f.point(del(doomed));
  await f.send("touchStart", p.x, p.y);
  const water = del(doomed).locator(".vs-delete-water");
  // Sample rendered geometry (not just the timer flag) so a missing CSS
  // animation cannot silently pass. A rising surface moves up inside Delete.
  await f.page.waitForFunction(() => document.querySelector('.vs-thread-delete[data-holding="true"] .vs-delete-water'));
  const top = () => water.evaluate(el => el.getBoundingClientRect().top);
  const first = await top();
  await delay(145);
  const later = await top();
  assert.ok(first - later > 1, "water rises as the user holds Delete");
  await f.send("touchCancel");
  await delay(800);
  assert.deepEqual(f.deleted, [], "an interrupted hold must not later complete");
  assert.ok(await top() > later + 1, "released water drains");
  await f.send("touchStart", p.x, p.y);
  await f.send("touchMove", p.x - 90, p.y + 20);
  await delay(850);
  await f.send("touchEnd");
  assert.deepEqual(f.deleted, [], "moving off Delete must cancel");
  if (await f.row(doomed).getAttribute("data-open") !== "true") await f.reveal(doomed);
  async function holdUntilGone(item) {
    const start = await f.point(del(item));
    await f.send("touchStart", start.x, start.y);
    await f.row(item).waitFor({ state: "detached" }); // server is still blocked
    // React may remove the row one event-loop turn before Playwright receives
    // the intercepted network request. Do not assume an ordering between them.
    for (let i = 0; i < 100 && !f.pending.has(item.id); i++) await delay(20);
    assert.ok(f.pending.has(item.id), "server has not acknowledged the deletion");
    await delay(240); // leaving the finger down must not trigger another removal
    await f.send("touchEnd");
    assert.equal(await f.active(), active.id, "release over the next row must not open it");
  }
  await holdUntilGone(doomed);
  await f.settle(doomed, 200);
  // A new intentional interaction must not be swallowed by the release guard.
  await f.reveal(restore);
  await f.naturalTap(f.action(restore, "Pin"));
  await f.page.waitForFunction(key => JSON.parse(localStorage.getItem("vivian-pinned-chats") || "[]").includes(key), restore.id);
  await f.reveal(restore);
  await holdUntilGone(restore);
  await f.settle(restore, 503);
  await f.row(restore).waitFor();
  await f.drawer.getByText(/ลบแชตไม่สำเร็จ/).waitFor();
  assert.equal(await f.row(doomed).count(), 0);
  assert.equal(await f.drawer.locator("[data-chat-id]").first().getAttribute("data-chat-id"), restore.id, "failed deletion returns the pinned row to its original position");
  assert.deepEqual(await f.page.evaluate(() => JSON.parse(localStorage.getItem("vivian-pinned-chats") || "[]")), [restore.id]);
  assert.deepEqual(f.deleted, [doomed.id, restore.id]);
  assert.deepEqual(f.writes, []);
});

test("desktop keyboard: actions start hidden; releasing Space cancels; reduced motion has no running waves", { timeout: 25_000 }, async t => {
  const f = await setup(t, { desktop: true, reducedMotion: "reduce" });
  const item = handles[1];
  await f.main(item).focus();
  await f.page.keyboard.press("Shift+F10");
  const remove = f.action(item, "Hold to delete");
  await remove.waitFor();
  await remove.focus();
  await f.page.keyboard.down("Space");
  await f.page.waitForFunction(() => document.querySelector('.vs-thread-delete[data-holding="true"]'));
  const reducedWave = await remove.locator(".vs-delete-water svg").evaluate(el => {
    const s = getComputedStyle(el);
    return s.display === "none" || s.visibility === "hidden" || s.animationName === "none";
  });
  assert.ok(reducedWave, "reduced motion disables the traveling water edge");
  const waveMotion = await remove.evaluate(el => [el, ...el.querySelectorAll("*")].flatMap(node =>
    [null, "::before", "::after"].map(pseudo => getComputedStyle(node, pseudo))).filter(style =>
      style.animationName !== "none" && style.animationDuration.split(",").some(duration => parseFloat(duration) > 0)
      && style.animationIterationCount.split(",").some(count => count.trim() === "infinite")).length);
  assert.equal(waveMotion, 0, "no continuous decorative animation with reduced motion");
  await f.page.keyboard.up("Space");
  await delay(850);
  assert.deepEqual(f.deleted, []);
  await f.page.keyboard.press("Escape");
  assert.notEqual(await f.row(item).getAttribute("data-open"), "true");
  assert.equal(await f.active(), handles[0].id);
});
