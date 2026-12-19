import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { test } from "node:test";
import { chromium } from "playwright";

const base = new URL(process.env.VIVIAN_TEST_BASE);
assert.equal(base.protocol, "http:");
assert.equal(base.hostname, "127.0.0.1");
const profile = { displayName: "Character Studio test", relationship: "close_friend", onboarded: true };
const fixture = process.env.VIVIAN_STAGE_FIXTURE ? await import(pathToFileURL(process.env.VIVIAN_STAGE_FIXTURE).href) : null;
const deviceLayouts = [
  { name: "desktop", viewport: { width: 1440, height: 900 }, hasTouch: false, isMobile: false },
  { name: "phone", viewport: { width: 384, height: 832 }, hasTouch: true, isMobile: true },
];

test("Character Studio keeps the preview visible and supports web context actions", async () => {
  const executablePath = process.env.VIVIAN_TEST_BROWSER;
  const browser = await chromium.launch({
    headless: true, ...(fixture ? { args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] } : {}), ...(executablePath ? { executablePath } : existsSync(chromium.executablePath()) ? {} : { channel: "chrome" }),
  });
  try {
    for (const { name, ...options } of deviceLayouts.filter(({ name }) => !process.env.VIVIAN_CHARACTER_DEVICE || name === process.env.VIVIAN_CHARACTER_DEVICE)) {
      const ctx = await browser.newContext({ ...options, deviceScaleFactor: 1, reducedMotion: "reduce", serviceWorkers: "block" });
      try {
        const sent = [];
        const fixtures = {
          "/api/account": { user: { id: "character-fixture", email: "character@example.test" }, tier: "free", storage: { usedBytes: 0, limitBytes: null }, selectedRequest: null, userProfile: profile, capabilities: { canUseCloudModels: false, canUseCloudScenes: false, canViewSharedModels: false } },
          "/api/user-profile": { userId: "character-fixture", profile },
          "/api/conversations": { conversations: [], messages: [], hasMore: false, ok: true },
          "/api/voice/preferences": { speechLanguage: "th" },
          "/api/models": { userId: "character-fixture", tier: "free", cloudAllowed: false, models: [], usage: null, preference: null },
          "/api/scenes": { scenes: [], preferences: { autoScene: false, activeSceneId: null, preset: "day", revision: "fixture" } },
        };
        await ctx.route("**/*", async (route) => {
          const req = route.request(), url = new URL(req.url());
          if (url.origin !== base.origin) return route.abort();
          if (req.method() !== "GET") { sent.push(url.pathname); return route.abort(); }
          if (!url.pathname.startsWith("/api/")) return route.continue();
          return route.fulfill(Object.hasOwn(fixtures, url.pathname)
            ? { json: fixtures[url.pathname] }
            : { status: 503, json: { error: "Not part of the Character Studio fixture" } });
        });
        await ctx.addInitScript(() => localStorage.setItem("vivian_auth_token", "character-studio-local-test"));
        const page = fixture ? await fixture.seedStageFixture(ctx, base, { token: "character-studio-local-test" }) : await ctx.newPage();
        const errors = [];
        page.on("pageerror", (error) => errors.push(error.stack || error.message));
        const consoleErrors = [];
        page.on("console", (entry) => { if (entry.type() === "error" || entry.type() === "warning") consoleErrors.push(entry.text()); });
        await page.goto(new URL("/more", base).toString());
        await page.locator(".vs-cards").getByRole("button", { name: "ตัวละคร", exact: true }).click();
        await page.waitForURL((url) => url.pathname === "/setting" && url.searchParams.get("panel") === "character");
        const preview = page.locator("section[data-character-preview]");
        const inspector = page.locator("section.character-studio-inspector");
        const canvas = preview.locator("canvas");
        const menu = page.getByRole("menu", { name: "ตัวเลือกพรีวิว" });
        const menuButton = page.getByRole("button", { name: "ตัวเลือกพรีวิว" });
        await preview.waitFor();
        try { await inspector.waitFor({ timeout: 8_000 }); }
        catch (error) {
          const geometry = await page.locator(".companion-shell").evaluate((root) => [
            root,
            ...root.children,
          ].slice(0, 14).map((node) => ({
            cls: node.className,
            rect: node.getBoundingClientRect().toJSON(),
            display: getComputedStyle(node).display,
            visibility: getComputedStyle(node).visibility,
            columns: getComputedStyle(node).gridTemplateColumns,
          })));
          console.error(JSON.stringify({ name, errors, geometry }));
          if (process.env.VIVIAN_TEST_SCREENSHOTS) await page.screenshot({
            path: join(process.env.VIVIAN_TEST_SCREENSHOTS, "character-studio-missing-" + name + ".png"),
          });
          throw error;
        }
        await canvas.waitFor();
        const pre = await preview.boundingBox();
        const panel = await inspector.boundingBox();
        assert.ok(pre && panel && pre.height >= 180);
        if (name === "desktop") assert.ok(pre.x + pre.width <= panel.x + 1, "desktop preview and inspector are side by side");
        else assert.ok(pre.y + pre.height <= panel.y + 1, "phone preview stays above the inspector");
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
        await canvas.evaluate((el) => { el.dataset.fixtureMount = "original"; });
        if (fixture) {
          const modelKey = "vivian-model-transform:" + fixture.fixtureModelId;
          const zoomIn = preview.getByRole("button", { name: "ซูมเข้า", exact: true });
          const zoomOut = preview.getByRole("button", { name: "ซูมออก", exact: true });
          const twoDCanvas = canvas.and(preview.locator('canvas[data-avatar-mode="3d"][data-avatar-vertices]'));
          try { await twoDCanvas.waitFor({ timeout: 24_000 }); }
          catch (error) {
            console.error(JSON.stringify({
              name, errors, consoleErrors,
              data: await canvas.evaluate((node) => ({...node.dataset})),
              editorStatus: (await inspector.innerText()).split("\n").filter((line) => /โหลด|error|WebGL|module|fetch/i.test(line)).slice(0, 25),
            }));
            if (process.env.VIVIAN_TEST_SCREENSHOTS) await page.screenshot({
              path: join(process.env.VIVIAN_TEST_SCREENSHOTS, "character-model-missing-" + name + ".png"),
            });
            throw error;
          }
          await page.waitForFunction(() => {
            const stage = document.querySelector('[data-character-preview] canvas[data-avatar-vertices]');
            return Number(stage?.dataset.avatarVertices) > 0 && Number(stage?.dataset.avatarDrawCalls) > 0;
          });
          if (process.env.VIVIAN_TEST_SCREENSHOTS) await page.screenshot({
            path: join(process.env.VIVIAN_TEST_SCREENSHOTS, "character-preview-ready-" + name + ".png"),
          });
          const b = await canvas.boundingBox();
          const center = { x: Math.round(b.x + b.width / 2), y: Math.round(b.y + b.height / 2) };
          if (name === "desktop") {
            await page.mouse.move(center.x, center.y);
            await page.mouse.down();
            await page.mouse.move(center.x + 68, center.y + 35, { steps: 6 });
            await page.mouse.up();
            await page.waitForFunction((k) => JSON.parse(localStorage.getItem(k) || "null")?.x >= 40, modelKey);
            await page.mouse.wheel(0, -140);
            await page.waitForFunction((k) => JSON.parse(localStorage.getItem(k) || "null")?.scale > 1.03, modelKey);
          } else {
            const mover = await ctx.newCDPSession(page);
            const contact = (delta, id) => ({ id, x: center.x + delta, y: center.y });
            await mover.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [contact(-28, 1), contact(28, 2)] });
            await mover.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [contact(-59, 1), contact(59, 2)] });
            await mover.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
            await mover.detach();
            await page.waitForFunction((k) => JSON.parse(localStorage.getItem(k) || "null")?.scale > 1.1, modelKey);
          }
          const scale = async () => page.evaluate((k) => JSON.parse(localStorage.getItem(k)).scale, modelKey);
          const before = await scale();
          await zoomOut.click();
          assert.ok(await scale() < before, "zoom out reduces the viewer scale");
          const smaller = await scale();
          await zoomIn.click();
          assert.ok(await scale() > smaller, "zoom in increases the viewer scale");
          await menuButton.click();
          await menu.getByRole("menuitem", { name: "รีเซ็ตมุมพรีวิว", exact: true }).click();
          assert.deepEqual(await page.evaluate((k) => JSON.parse(localStorage.getItem(k)), modelKey), { x: 0, y: 0, scale: 1 });
        }

        if (name === "desktop") {
          await canvas.click({ button: "right", position: { x: 90, y: 100 } });
          await menu.waitFor();
          await menu.getByRole("menuitem", { name: "สีหน้า", exact: true }).click();
        } else {
          const client = await ctx.newCDPSession(page);
          const bounds = await canvas.boundingBox();
          assert.ok(bounds);
          const sendTouch = (type, touchPoints) => client.send("Input.dispatchTouchEvent", { type, touchPoints });
          const contact = { x: Math.round(bounds.x + 100), y: Math.round(bounds.y + 100), id: 1 };
          const tapPreview = async () => {
            await sendTouch("touchStart", [contact]);
            await sendTouch("touchEnd", []);
          };
          const modelKey = fixture ? "vivian-model-transform:" + fixture.fixtureModelId : null;
          let scaleBeforeMenu = null;
          if (modelKey) {
            await preview.getByRole("button", { name: "ซูมเข้า", exact: true }).tap();
            await page.waitForFunction((key) => JSON.parse(localStorage.getItem(key) || "null")?.scale > 1.03, modelKey);
            scaleBeforeMenu = await page.evaluate((key) => JSON.parse(localStorage.getItem(key)).scale, modelKey);
          }

          // A moving drag is not a tap and must not open the menu.
          await sendTouch("touchStart", [contact]);
          await sendTouch("touchMove", [{ ...contact, x: contact.x + 42 }]);
          await sendTouch("touchEnd", []);
          assert.equal(await menu.isVisible(), false);
          for (let i = 0; i < 3; i++) await tapPreview();
          await menu.waitFor({ timeout: 4_000 });
          if (modelKey) {
            assert.equal(await page.evaluate((key) => JSON.parse(localStorage.getItem(key)).scale, modelKey), scaleBeforeMenu,
              "opening the menu by triple tap must not also reset view framing");
          }
          await menu.getByRole("menuitem", { name: "สีหน้า", exact: true }).tap();
          if (modelKey) {
            await tapPreview();
            await tapPreview();
            assert.equal(await page.evaluate((key) => JSON.parse(localStorage.getItem(key)).scale, modelKey), scaleBeforeMenu,
              "wait for the third-tap interval before applying a double-tap reset");
            await page.waitForFunction((key) => JSON.parse(localStorage.getItem(key))?.scale === 1, modelKey);
          }
          await client.detach();
        }
        const expressionTab = inspector.getByRole("tab", { name: "สีหน้า", exact: true });
        assert.equal(await expressionTab.getAttribute("aria-selected"), "true");
        if (fixture) {
          const expression = inspector.getByRole("button", { name: "happy", exact: true });
          await expression.click();
          assert.equal(await expression.getAttribute("aria-pressed"), "true");
        }
        assert.equal(await canvas.getAttribute("data-fixture-mount"), "original");
        assert.equal(await preview.isVisible(), true);
        await inspector.getByRole("tab", { name: "ท่าทาง", exact: true }).click();
        if (fixture) {
          const motion = inspector.locator(".model-motion-group button[aria-pressed]").first();
          await motion.click();
          await motion.and(inspector.locator('button[aria-pressed="true"]')).waitFor({ timeout: 8_000 });
        }
        assert.equal(await canvas.getAttribute("data-fixture-mount"), "original");
        assert.equal(await preview.isVisible(), true);
        await menuButton.click();
        await menu.waitFor();
        await page.keyboard.press("Escape");
        await menu.waitFor({ state: "hidden" });
        assert.equal(await menuButton.evaluate((el) => document.activeElement === el), true);
        if (process.env.VIVIAN_TEST_SCREENSHOTS) await page.screenshot({
          path: join(process.env.VIVIAN_TEST_SCREENSHOTS, "character-studio-" + name + ".png"),
        });
        if (fixture && name === "desktop") {
          // A genuinely short window must let keyboard users see the current
          // popup item and scroll the main inspector to lower edit controls.
          await page.setViewportSize({ width: 1440, height: 280 });
          await menuButton.click();
          await menu.waitFor();
          await page.keyboard.press("End");
          const focusedWithinMenu = await menu.evaluate((node) => {
            const item = document.activeElement;
            const area = node.getBoundingClientRect();
            const target = item?.getBoundingClientRect();
            return node.contains(item) && target.top >= area.top - 1 && target.bottom <= area.bottom + 1;
          });
          assert.equal(focusedWithinMenu, true, "focus must scroll the active popup item into view");
          await page.keyboard.press("Escape");
          await menu.waitFor({ state: "hidden" });
          const canScroll = await inspector.evaluate((node) => {
            node.scrollTop = node.scrollHeight;
            return getComputedStyle(node).overflowY === "auto" && node.scrollTop > 0;
          });
          assert.equal(canScroll, true, "all edit controls remain reachable in a short desktop window");
          await page.setViewportSize(options.viewport);
          await inspector.getByRole("button", { name: "Live2D", exact: true }).click();
          await preview.locator('canvas[data-avatar-mode="live2d"]').waitFor();
          await inspector.getByRole("button", { name: "3D (VRM / FBX)", exact: true }).click();
          const reconnect = preview.locator('canvas[data-avatar-mode="3d"][data-avatar-vertices]');
          await reconnect.waitFor({ timeout: 25_000 });
          assert.ok(Number(await reconnect.getAttribute("data-avatar-vertices")) > 0);
        }
        await page.getByRole("link", { name: "กลับไปหน้าตั้งค่า", exact: true }).click();
        await page.waitForURL((url) => url.pathname === "/setting" && !url.searchParams.has("panel"));
        await preview.waitFor({ state: "hidden" });
        await page.locator(".is-settings-surface").waitFor();
        assert.deepEqual(sent, [], "preview and context interactions must not write account data");
        assert.deepEqual(errors, [], name);
      } finally {
        await ctx.close();
      }
    }
  } finally {
    await browser.close();
  }
});
