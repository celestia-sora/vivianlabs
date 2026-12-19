import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { test } from "node:test";
import { chromium, webkit } from "playwright";

const base = new URL(process.env.VIVIAN_TEST_BASE);
assert.equal(base.protocol, "http:");
assert.equal(base.hostname, "127.0.0.1");
const useWebKit = process.env.VIVIAN_TEST_ENGINE === "webkit";
const profile = { displayName: "Character touch fixture", relationship: "close_friend", onboarded: true };

test("Character opens the menu only on the third quick touch tap", async () => {
  const engine = useWebKit ? webkit : chromium;
  const executablePath = process.env.VIVIAN_TEST_BROWSER;
  const browser = await engine.launch({
    headless: true,
    ...(executablePath ? { executablePath } : !useWebKit && !existsSync(engine.executablePath()) ? { channel: "chrome" } : {}),
  });
  try {
    const context = await browser.newContext({
      viewport: { width: 393, height: 852 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1,
      reducedMotion: "no-preference", serviceWorkers: "block",
    });
    try {
      const requests = [];
      const responses = {
        "/api/account": {
          user: { id: "touch-fixture", email: "touch@example.test" }, tier: "free", storage: { usedBytes: 0, limitBytes: null },
          selectedRequest: null, userProfile: profile,
          capabilities: { canUseCloudModels: false, canUseCloudScenes: false, canViewSharedModels: false },
        },
        "/api/user-profile": { userId: "touch-fixture", profile },
        "/api/conversations": { conversations: [], messages: [], hasMore: false, ok: true },
        "/api/voice/preferences": { speechLanguage: "th" },
        "/api/models": { userId: "touch-fixture", tier: "free", cloudAllowed: false, models: [], usage: null, preference: null },
        "/api/scenes": { scenes: [], preferences: { autoScene: false, activeSceneId: null, preset: "day", revision: "fixture" } },
      };
      await context.route("**/*", async (route) => {
        const request = route.request(), url = new URL(request.url());
        if (url.origin !== base.origin) return route.abort();
        if (request.method() !== "GET") { requests.push(url.pathname); return route.abort(); }
        if (!url.pathname.startsWith("/api/")) return route.continue();
        return route.fulfill(Object.hasOwn(responses, url.pathname)
          ? { json: responses[url.pathname] } : { status: 503, json: { error: "Not in fixture" } });
      });
      await context.addInitScript(() => localStorage.setItem("vivian_auth_token", "character-touch-fixture"));
      const page = await context.newPage();
      const errors = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await page.goto(new URL("/more", base).toString());
      await page.locator(".vs-cards").getByRole("button", { name: "ตัวละคร", exact: true }).tap();
      await page.waitForURL((url) => url.pathname === "/setting" && url.searchParams.get("panel") === "character");

      const canvas = page.locator("section[data-character-preview] canvas");
      const inspector = page.locator(".character-studio-inspector");
      const options = page.getByRole("button", { name: "ตัวเลือกพรีวิว" });
      const menu = page.getByRole("menu", { name: "ตัวเลือกพรีวิว" });
      await canvas.waitFor();
      const bounds = await canvas.boundingBox();
      assert.ok(bounds);
      const canvasLayout = () => canvas.evaluate((node) => [node.offsetLeft, node.offsetTop, node.offsetWidth, node.offsetHeight]);
      const layoutBefore = await canvasLayout();
      const finger = { clientX: bounds.x + 85, clientY: bounds.y + 95, identifier: 5 };
      // Windows WebKit does not expose a constructible Touch. Use the direct
      // touch fields it delivers to the real listener, plus PointerEvent for
      // the independent pointer interruption caused by native UI.
      const emitSequence = (...events) => canvas.evaluate((node, actions) => actions.map(({ type, target, interrupt, pinch }) => {
          const point = { pointerType: "touch", pointerId: 23, isPrimary: true, ...target, bubbles: true, cancelable: true };
          if (interrupt) node.dispatchEvent(new PointerEvent("pointerdown", point));
          const contact = new Event(type, { bubbles: true, cancelable: true });
          const touches = type === "touchstart" || type === "touchmove"
            ? pinch ? [target, { ...target, identifier: 6 }] : [target] : [];
          Object.defineProperties(contact, { touches: { value: touches }, changedTouches: { value: [target] } });
          const prevented = !node.dispatchEvent(contact);
          if (interrupt) node.dispatchEvent(new PointerEvent("pointercancel", point));
          return prevented;
        }), events);
      const emit = async (type, target = finger, options = {}) => (await emitSequence({ type, target, ...options }))[0];

      const tap = (target = finger, { interrupt = false } = {}) => [
        { type: "touchstart", target, interrupt },
        { type: "touchend", target },
      ];
      assert.equal((await emitSequence(...tap(), ...tap()))[0], true, "claim native preview touch before the browser loupe");
      assert.equal(await menu.count(), 0, "two taps do not open a menu");
      await page.waitForTimeout(400);
      await emitSequence(...tap(finger, { interrupt: true }), ...tap(finger, { interrupt: true }), ...tap(finger, { interrupt: true }));
      await menu.waitFor({ timeout: 3_000 });
      assert.equal(await menu.evaluate((node) => getComputedStyle(node).animationName), "character-studio-menu-in");
      const ignored = await canvas.evaluate((node, point) =>
        !node.dispatchEvent(new PointerEvent("pointerdown", { ...point, pointerType: "mouse", button: 0, bubbles: true, cancelable: true })), finger);
      assert.equal(ignored, true, "a synthesized mouse press after the third tap does not dismiss the menu");
      await menu.getByRole("menuitem", { name: "สีหน้า", exact: true }).tap();
      assert.equal(await inspector.getByRole("tab", { name: "สีหน้า", exact: true }).getAttribute("aria-selected"), "true");

      await emit("touchstart");
      await page.waitForTimeout(550);
      const nativeMenu = await canvas.evaluate((node, point) =>
        !node.dispatchEvent(new MouseEvent("contextmenu", { ...point, button: 2, bubbles: true, cancelable: true })), finger);
      assert.equal(nativeMenu, true, "do not show the native menu on a preview hold");
      await emit("touchend");
      await emitSequence(...tap(), ...tap());
      assert.equal(await menu.count(), 0, "a long press does not become the first tap");
      await page.waitForTimeout(400);

      const move = { ...finger, clientX: finger.clientX + 40 };
      for (const interruptions of [
        [{ type: "touchmove", target: move }, { type: "touchend", target: move }],
        [{ type: "touchstart", target: finger, pinch: true }, { type: "touchend", target: finger }],
        [{ type: "touchcancel", target: finger }],
      ]) {
        await emitSequence(...tap(), { type: "touchstart", target: finger }, ...interruptions, ...tap(), ...tap());
        assert.equal(await menu.count(), 0, "a drag, pinch or cancellation discards earlier taps");
        await page.waitForTimeout(400);
      }

      await emitSequence(...tap(), ...tap(), ...tap({ ...finger, clientX: finger.clientX + 80 }));
      assert.equal(await menu.count(), 0, "unrelated points do not combine into a triple tap");
      await page.waitForTimeout(400);

      // Also use the engine's trusted touchscreen input, not just the direct
      // event interruption fixture above.
      await page.emulateMedia({ reducedMotion: "reduce" });
      for (let i = 0; i < 3; i++) await page.touchscreen.tap(finger.clientX, finger.clientY);
      await menu.waitFor({ timeout: 3_000 });
      assert.equal(await menu.evaluate((node) => getComputedStyle(node).animationName), "none");
      await page.keyboard.press("Escape");
      await menu.waitFor({ state: "hidden" });
      await options.tap();
      await menu.waitFor();
      assert.equal(await menu.evaluate((node) => getComputedStyle(node).animationName), "none");
      assert.equal(await inspector.getByRole("tablist").evaluate((node) => getComputedStyle(node, "::before").transitionDuration), "0s");
      await page.keyboard.press("Escape");
      await menu.waitFor({ state: "hidden" });
      assert.equal(await options.evaluate((node) => document.activeElement === node), true);
      assert.deepEqual(await canvasLayout(), layoutBefore, "the new control springs leave canvas layout untouched");
      assert.deepEqual(requests, []);
      assert.deepEqual(errors, []);
      await page.getByRole("link", { name: "กลับไปหน้าตั้งค่า" }).tap();
      await page.waitForURL((url) => url.pathname === "/setting" && !url.searchParams.has("panel"));
      await canvas.waitFor({ state: "detached" });
    } finally {
      await context.close();
    }
  } finally {
    await browser.close();
  }
});
