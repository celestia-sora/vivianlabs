import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { test } from "node:test";
import { chromium, webkit } from "playwright";

const iPadWebKit = process.env.VIVIAN_TEST_ENGINE === "webkit";

// Disposable browser contexts only. A production smoke additionally requires an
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

async function setup(t, { reducedMotion = "no-preference", desktop = false, tablet = false } = {}) {
  const browser = tablet ? await webkit.launch({ headless: true }) : await chromium.launch({ headless: true,
    ...(process.env.VIVIAN_TEST_BROWSER ? { executablePath: process.env.VIVIAN_TEST_BROWSER }
      : existsSync(chromium.executablePath()) ? {} : { channel: "chrome" }) });
  t.after(() => browser.close());
  const context = await browser.newContext({
    viewport: tablet ? { width: 820, height: 1180 } : desktop ? { width: 1440, height: 900 } : { width: 384, height: 832 },
    ...(tablet ? { colorScheme: "dark", deviceScaleFactor: 1,
      userAgent: "Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1" } : {}),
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
  await context.addInitScript(({ history, tablet }) => {
    if (tablet) localStorage.setItem("vivian-theme", "dark");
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
  }, { history: handles, tablet });
  const page = await context.newPage();
  page.setDefaultTimeout(6500);
  await page.goto(new URL("/chat", base).href);
  const drawer = page.locator(".vs-drawer-panel");
  const menu = page.getByRole("button").and(page.locator('[aria-controls="vivian-navigation"]'));
  const row = thread => drawer.locator('[data-chat-id="' + thread.id + '"]');
  const main = thread => row(thread).locator(".vs-chat-item");
  const action = (thread, verb) => {
    const selector = verb === "Hold to delete" ? "button.vs-thread-delete" : 'button.vs-thread-pin[aria-pressed="' + (verb === "Unpin") + '"]';
    return row(thread).getByRole("button").and(row(thread).locator(selector));
  };
  const active = () => page.evaluate(() => localStorage.getItem("vivian-active-conversation"));
  const waitActive = thread => page.waitForFunction(key => localStorage.getItem("vivian-active-conversation") === key, thread.id);
  if (!desktop) await menu.tap();
  await row(handles[1]).waitFor();
  const session = tablet ? null : await context.newCDPSession(page);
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

test("A55: scrolling and swiping never open a chat; revealed pin and unpin affect exactly one row", { timeout: 45_000, skip: iPadWebKit }, async t => {
  const f = await setup(t);
  const [active, item, other] = handles;
  assert.equal(await f.drawer.getByRole("button").and(f.drawer.locator(".vs-thread-actions button")).count(), 0, "no always-on actions");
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

test("A55: only a completed hold deletes; requests are optimistic, single and reversible on failure", { timeout: 50_000, skip: iPadWebKit }, async t => {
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

test("desktop keyboard: actions start hidden; releasing Space cancels; reduced motion has no running waves", { timeout: 25_000, skip: iPadWebKit }, async t => {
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

async function sampleDeleteRail(f, row) {
  const deleteEdge = await row.evaluate(el => el.querySelector(".vs-thread-delete").getBoundingClientRect().left - el.getBoundingClientRect().left);
  const capture = await row.screenshot({ scale: "css" });
  return await await f.page.evaluate(async ({ png, seam }) => {
    const image = new Image();
    image.src = "data:image/png;base64," + png;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = image.width; canvas.height = image.height;
    const ctx = canvas.getContext("2d"); ctx.drawImage(image, 0, 0);
    const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
    let redPastSeam = 0, redUnderFace = 0;
    for (let y = 2; y < image.height - 2; y++) for (let x = 1; x < image.width - 1; x++) {
      const at = 4 * (y * image.width + x);
      const [r, g, b] = data.subarray(at, at + 3);
      if (!(r > 75 && r - g > 28 && r - b > 16)) continue;
      if (x > seam + 2) redPastSeam++;
      if (x < seam - 2) redUnderFace++;
    }
    return { redPastSeam, redUnderFace };
  }, { png: capture.toString("base64"), seam: deleteEdge });
}

test("iPad-size WebKit dark: the pressed/swiped face does not shrink or expose red behind it", { timeout: 30_000, skip: !iPadWebKit }, async t => {
  const f = await setup(t, { tablet: true });
  const thread = handles[1], face = f.main(thread), row = f.row(thread);
  await f.page.locator('html[data-vivian-theme="dark"]').waitFor();
  const p = await f.point(face, .7);
  const dimensions = () => row.evaluate(el => {
    const face = el.querySelector(".vs-chat-item").getBoundingClientRect();
    const bounds = el.getBoundingClientRect();
    return { offset: face.left - bounds.left, width: face.width };
  });
  const original = await dimensions();
  await f.page.mouse.move(p.x, p.y);
  await f.page.mouse.down();
  try {
    // Move far enough to expose both Pin and part of Delete on the same lane.
    await f.page.mouse.move(p.x - 94, p.y, { steps: 5 });
    await f.page.waitForFunction(key => document.querySelector('[data-chat-id="' + key + '"]')?.hasAttribute("data-dragging"), thread.id);
    // WebKit posts the mouse moves before React has painted the final drag
    // lane; data-dragging only proves the first move was processed.
    await f.page.waitForFunction(({ key, expected }) => {
      const row = document.querySelector('[data-chat-id="' + key + '"]');
      const face = row?.querySelector(".vs-chat-item");
      return face && Math.abs(face.getBoundingClientRect().left - row.getBoundingClientRect().left - expected) < 2;
    }, { key: thread.id, expected: original.offset - 94 }, { timeout: 3000 });
    const { offset, width } = await dimensions();
    assert.ok(Math.abs(width - original.width) < 1, "pressed style must not scale the draggable face: " + JSON.stringify({ original, offset, width }));
    assert.ok(Math.abs(offset - original.offset + 94) < 2, "held row face follows the drag instead of jumping");
    const colors = await sampleDeleteRail(f, row);
    assert.ok(colors.redPastSeam > 100, "actual WebKit pixels include the partially exposed Delete rail");
    assert.equal(colors.redUnderFace, 0, "Delete red stays inside its own section, never behind Pin or the chat face");
  } finally { await f.page.mouse.up(); }
  assert.equal(await f.active(), handles[0].id);
  assert.deepEqual(f.deleted, []);
});

// Playwright WebKit on Windows cannot dispatch CDP touch moves. Dispatch known
// pointer phases in WebKit and measure its real CSS/composited pixels. A physical
// iPad check is still needed to validate OS gesture arbitration and rendering.
test("iPad-size WebKit dark: one coherent swipe seam, no re-grab jump, reverse and cancel safely", { timeout: 45_000, skip: !iPadWebKit }, async t => {
  const f = await setup(t, { tablet: true });
  const [initial, thread] = handles;
  await f.page.locator('html[data-vivian-theme="dark"]').waitFor();
  const row = f.row(thread), face = f.main(thread);
  await f.point(face, .65);
  await face.evaluate(el => {
    // No live hardware pointer exists for these explicit WebKit phases. Keep
    // capture scoped to this row; Android still tests native browser capture.
    const captured = new Set();
    Object.assign(el, {
      setPointerCapture: id => { captured.add(id); },
      hasPointerCapture: id => captured.has(id),
      releasePointerCapture: id => { captured.delete(id); },
    });
  });
  const geometry = () => row.evaluate(el => ({
    offset: el.querySelector(".vs-chat-item").getBoundingClientRect().left - el.getBoundingClientRect().left,
    open: el.dataset.open === "true",
    dragging: el.hasAttribute("data-dragging"),
  }));
  const phase = (type, x, y, id = 41) => face.evaluate((el, { type, x, y, id }) => {
    el.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true,
      pointerId: id, isPrimary: true, pointerType: "touch", button: type === "pointermove" ? -1 : 0,
      buttons: type === "pointerup" || type === "pointercancel" ? 0 : 1, clientX: x, clientY: y,
    }));
  }, { type, x, y, id });
  const point = await f.point(face, .7);
  const left = dx => point.x - dx;
  const waitOpen = () => f.page.waitForFunction(key => {
    const el = document.querySelector('[data-chat-id="' + key + '"]');
    return el?.dataset.open === "true" && el.querySelector(".vs-chat-item").getBoundingClientRect().right <=
      el.querySelector(".vs-thread-actions").getBoundingClientRect().left + 1;
  }, thread.id);
  const waitClosed = () => f.page.waitForFunction(key => {
    const el = document.querySelector('[data-chat-id="' + key + '"]');
    return el?.dataset.open !== "true" && !el?.hasAttribute("data-dragging") &&
      Math.abs(el.querySelector(".vs-chat-item").getBoundingClientRect().left - el.getBoundingClientRect().left) < 1;
  }, thread.id);

  await phase("pointerdown", point.x, point.y);
  await phase("pointermove", left(30), point.y);
  await f.page.waitForFunction(key => document.querySelector('[data-chat-id="' + key + '"]')?.hasAttribute("data-dragging"), thread.id);
  assert.ok(Math.abs((await geometry()).offset + 30) < 2, "face follows each partial gesture");
  assert.equal(await f.action(thread, "Hold to delete").count(), 0, "partial action isn't interactive");
  await phase("pointercancel", left(30), point.y);
  await waitClosed();

  // Freeze the in-progress transition at an interior time using Web
  // Animations, then re-grab in the opposite direction. This measures the
  // jump reliably without racing the browser or hard-coding a frame delay.
  const regrab = await row.evaluate(async el => {
    const face = el.querySelector(".vs-chat-item");
    const rowLeft = el.getBoundingClientRect().left;
    const rc = el.getBoundingClientRect(), x = rc.left + rc.width * .58, y = rc.top + rc.height / 2;
    const dispatch = (type, id, dx) => face.dispatchEvent(new PointerEvent(type, {
      bubbles: true, cancelable: true, pointerId: id, isPrimary: true, pointerType: "touch",
      button: type === "pointermove" ? -1 : 0, buttons: type === "pointerup" || type === "pointercancel" ? 0 : 1,
      clientX: x + dx, clientY: y,
    }));
    const nextFrame = () => new Promise(r => requestAnimationFrame(r));
    dispatch("pointerdown", 42, 0); dispatch("pointermove", 42, -35);
    await nextFrame(); await nextFrame();
    dispatch("pointerup", 42, -35);
    await nextFrame(); await nextFrame();
    const moving = el.getAnimations({ subtree: true }).find(a => a.transitionProperty === "transform");
    if (!moving) throw new Error("Expected an in-flight swipe transform");
    moving.pause(); moving.currentTime = moving.effect.getTiming().duration / 4;
    const before = face.getBoundingClientRect().left - rowLeft;
    dispatch("pointerdown", 43, 0); dispatch("pointermove", 43, 11);
    await nextFrame(); await nextFrame();
    const after = face.getBoundingClientRect().left - rowLeft;
    dispatch("pointermove", 43, 61); dispatch("pointerup", 43, 61);
    return { before, after };
  });
  assert.ok(regrab.before < -30 && regrab.before > -126, "re-grab began while the row was visibly moving");
  assert.ok(Math.abs((regrab.after - regrab.before) - 11) < 3,
    "re-grab follows the finger, not the already-committed open snap: " + JSON.stringify(regrab));
  await waitClosed();
  for (let repeat = 0; repeat < 2; repeat++) {
    await phase("pointerdown", point.x, point.y);
    await phase("pointermove", left(80), point.y);
    await phase("pointerup", left(80), point.y);
    await waitOpen();
    const reverse = await f.point(face, .75);
    await phase("pointerdown", reverse.x, reverse.y);
    await phase("pointermove", reverse.x + 58, reverse.y);
    await phase(repeat ? "pointerup" : "pointercancel", reverse.x + 58, reverse.y);
    if (repeat) await waitClosed();
    else {
      await waitOpen();
      await face.press("Escape");
      await waitClosed();
    }
  }
  assert.equal(await f.active(), initial.id);
  assert.deepEqual(f.deleted, []);
  assert.deepEqual(f.writes, []);
});
