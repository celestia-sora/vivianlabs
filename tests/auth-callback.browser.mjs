import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { after, before, test } from "node:test";
import { chromium } from "playwright";

const rawBase = process.env.VIVIAN_TEST_BASE;
assert.ok(rawBase, "Set VIVIAN_TEST_BASE to a localhost Vivian server without dev sign-in shortcuts.");
const base = new URL(rawBase);
assert.ok(base.protocol === "http:" && base.hostname === "127.0.0.1", "Browser auth tests run only on IPv4 loopback.");
assert.ok(!base.username && !base.password && !base.search && !base.hash, "Use a plain loopback test URL.");

const fixtureToken = "local-test-session";
const tokenKey = "vivian_auth_token";
const landingPath = process.env.VIVIAN_TEST_LANDING ?? "/home";
assert.ok(landingPath === "/" || landingPath === "/home", "Expected Vivian landing is /home (or / on the old route layout).");
const account = { user: { id: "test-user", email: "local@example.test" } };
let browser;

before(async () => {
  const executablePath = process.env.VIVIAN_TEST_BROWSER;
  const chromiumOptions = executablePath
    ? { executablePath }
    : existsSync(chromium.executablePath()) ? {} : { channel: "chrome" };
  browser = await chromium.launch({ headless: true, ...chromiumOptions });
});
after(async () => { await browser?.close(); });

async function fixture(t, state = { status: 200 }) {
  const context = await browser.newContext({
    viewport: { width: 412, height: 890 },
    isMobile: true,
    hasTouch: true,
    deviceScaleFactor: 2.6,
    serviceWorkers: "block",
  });
  t.after(() => context.close());

  const verifies = [];
  await context.route("**/*", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== base.origin) return route.abort();
    if (url.pathname === "/api/account") {
      const verifiedSelection = request.headers().authorization === "Bearer " + fixtureToken;
      verifies.push(verifiedSelection);
      const status = verifiedSelection ? state.status : 401;
      return route.fulfill({ status, json: status === 200 ? account : { error: "Local fixture rejected session." } });
    }
    if (url.pathname.startsWith("/api/")) {
      // No requests reach a real provider, database, or account during the test.
      return route.fulfill({ status: 503, json: { error: "Not used by the local auth fixture." } });
    }
    return route.continue();
  });
  return { context, page: await context.newPage(), verifies };
}

async function gotoCallback(page, hash) {
  await page.goto(new URL("/" + hash, base).toString(), { waitUntil: "domcontentloaded" });
}

async function expectHome(page) {
  await page.waitForURL((url) => url.pathname === landingPath && !url.hash);
  await page.getByRole("navigation", { name: "Main" }).waitFor();
  const url = new URL(page.url());
  assert.equal(url.pathname, landingPath);
  assert.equal(url.hash, "");
  assert.equal(await page.evaluate(([key, expected]) => localStorage.getItem(key) === expected, [tokenKey, fixtureToken]), true);
}

test("fresh phone: verified callback enters Home without exposing the fragment", async (t) => {
  const { page, verifies } = await fixture(t);
  assert.equal(await page.context().storageState().then((state) => state.origins.length), 0);
  await gotoCallback(page, "#token=" + fixtureToken);
  await expectHome(page);
  assert.ok(verifies.length > 0 && verifies.every(Boolean));
});

test("fresh phone: rejected callback does not enter Home or keep the session", async (t) => {
  const { page, verifies } = await fixture(t, { status: 401 });
  await gotoCallback(page, "#token=" + fixtureToken);
  await page.getByRole("heading", { name: /ยืนยันการเข้าสู่ระบบไม่ผ่าน|เซสชันหมดอายุแล้ว/ }).waitFor();
  const url = new URL(page.url());
  assert.equal(url.pathname, "/login");
  assert.equal(url.hash, "");
  assert.equal(await page.evaluate((key) => localStorage.getItem(key) === null, tokenKey), true);
  assert.ok(verifies.length > 0 && verifies.every(Boolean));
});

test("fresh phone: unavailable verification can retry without re-login", async (t) => {
  const state = { status: 503 };
  const { page, verifies } = await fixture(t, state);
  await gotoCallback(page, "#token=" + fixtureToken);
  const retry = page.getByRole("button", { name: "ลองตรวจสอบอีกครั้ง" });
  await retry.waitFor();
  assert.equal(new URL(page.url()).pathname, "/login");
  state.status = 200;
  await retry.click();
  await expectHome(page);
  assert.ok(verifies.length >= 2 && verifies.every(Boolean));
});

test("fresh phone: malformed callback shows a generic error without verifying it", async (t) => {
  const { page, verifies } = await fixture(t);
  await gotoCallback(page, "#token=%");
  await page.getByRole("heading", { name: "ยืนยันการเข้าสู่ระบบไม่ผ่าน" }).waitFor();
  const url = new URL(page.url());
  assert.equal(url.pathname, "/login");
  assert.equal(url.hash, "");
  assert.equal(verifies.length, 0);
});

test("fresh phone: blocked storage stops before verification", async (t) => {
  const { page, context, verifies } = await fixture(t);
  await context.addInitScript((key) => {
    const setItem = Storage.prototype.setItem;
    Storage.prototype.setItem = function (name, value) {
      if (name === key) throw new DOMException("Storage blocked by local fixture.", "SecurityError");
      return setItem.call(this, name, value);
    };
  }, tokenKey);
  await gotoCallback(page, "#token=" + fixtureToken);
  await page.getByRole("heading", { name: "บันทึกสถานะล็อกอินไม่ได้แฮะ" }).waitFor();
  assert.equal(new URL(page.url()).pathname, "/login");
  assert.equal(verifies.length, 0);
});
