import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { test } from "node:test";
import { chromium, webkit } from "playwright";

const base = new URL(process.env.VIVIAN_TEST_BASE);
assert.ok((base.protocol === "http:" && base.hostname === "127.0.0.1") ||
  (process.env.VIVIAN_TEST_PROD === "1" && base.origin === "https://vivianlabs.vercel.app"));
assert.equal(base.pathname, "/");

const words = {
  th: { lang: "th", character: "ตัวละคร", expressions: "สีหน้า", storage: "พื้นที่จัดเก็บ", refresh: "รีเฟรช", upload: "พื้นที่อัปโหลดไฟล์ ลากไฟล์มาวางหรือกดเลือกได้เลย", manage: "เมนูจัดการ" },
  en: { lang: "en", character: "Character", expressions: "Expressions", storage: "Storage", refresh: "Refresh", upload: "Upload files: drag and drop or choose a file", manage: "Manage" },
  ja: { lang: "ja", character: "キャラクター", expressions: "表情", storage: "ストレージ", refresh: "更新", upload: "ファイルをアップロード：ドラッグするか、クリックして選ぶ", manage: "を管理" },
  ko: { lang: "ko", character: "캐릭터", expressions: "표정", storage: "저장 공간", refresh: "새로고침", upload: "파일 업로드: 끌어다 놓거나 클릭해서 선택", manage: "관리" },
  zh: { lang: "zh-Hans", character: "角色", expressions: "表情", storage: "存储空间", refresh: "刷新", upload: "上传文件：拖放文件或点击选择", manage: "管理" },
};
const sceneName = "ฉากทดลองของ Sora ✦";
const sceneId = "e2a64b02-42ac-4822-b029-7bc739b6727f";
const profile = { displayName: "Sora Label Fixture", relationship: "close_friend", onboarded: true };
const account = {
  user: { id: "i18n-component-fixture", email: "locale@example.test" }, userProfile: profile,
  tier: "selected", storage: { usedBytes: 1024, limitBytes: 536870912 }, selectedRequest: null,
  capabilities: { tier: "selected", dailyChatLimit: 20, canUseCloudModels: true, canUseCloudScenes: true, canViewSharedModels: false },
  chatQuota: { allowed: true, tier: "selected", used: 0, limit: 20, remaining: 20 },
};
const fixture = {
  "/api/account": account,
  "/api/user-profile": { userId: account.user.id, profile },
  "/api/conversations": { conversations: [], messages: [], hasMore: false, ok: true },
  "/api/voice/preferences": { speechLanguage: "th" },
  "/api/models": { userId: account.user.id, tier: "selected", cloudAllowed: true, models: [], usage: null, preference: null },
  "/api/storage/status": { cloudAllowed: true, tier: "selected", usedBytes: 1024, personalLimitBytes: 536870912, checkedAt: "2026-12-20T03:00:00.000Z" },
  "/api/scenes": {
    scenes: [{ id: sceneId, label: sceneName, thumbnailUrl: "/missing-fixture.png" }],
    preferences: { autoScene: false, preset: "day", activeSceneId: null, revision: "fixture" },
  },
};

test("Settings components follow the app locale without rewriting user content", { timeout: 130_000 }, async (t) => {
  const engine = process.env.VIVIAN_TEST_ENGINE === "webkit" ? webkit : chromium;
  const executablePath = process.env.VIVIAN_TEST_BROWSER;
  const browser = await engine.launch({
    headless: true,
    ...(executablePath ? { executablePath } : engine === webkit || existsSync(engine.executablePath()) ? {} : { channel: "chrome" }),
  });
  try {
    for (const [locale, copy] of Object.entries(words)) {
      await t.test(locale, async () => {
        const context = await browser.newContext({
          viewport: { width: 820, height: 1180 },
          hasTouch: true, isMobile: true, reducedMotion: "reduce", serviceWorkers: "block",
        });
        try {
          await context.route("**/*", async (route) => {
            const request = route.request(), url = new URL(request.url());
            if (url.origin !== base.origin || request.method() !== "GET") return route.abort();
            if (!url.pathname.startsWith("/api/")) return route.continue();
            return route.fulfill(Object.hasOwn(fixture, url.pathname) ? { json: fixture[url.pathname] } : { status: 503, json: { error: "Outside the locale fixture" } });
          });
          await context.addInitScript((locale) => {
            localStorage.setItem("vivian_auth_token", "component-locale-fixture");
            localStorage.setItem("vivian-app-locale", locale);
          }, locale);
          const page = await context.newPage();
          page.setDefaultTimeout(10_000);
          await page.goto(new URL("/setting?panel=character", base).href, { waitUntil: "domcontentloaded", timeout: 50_000 });
          const studio = page.locator(".character-studio-inspector");
          await studio.getByRole("heading", { name: copy.character, exact: true }).waitFor();
          await studio.getByRole("tab", { name: copy.expressions, exact: true }).waitFor();
          await page.waitForFunction((lang) => document.documentElement.lang === lang, copy.lang);

          await page.goto(new URL("/setting?panel=status", base).href, { waitUntil: "domcontentloaded" });
          const storage = page.getByRole("dialog", { name: copy.storage, exact: true });
          await storage.getByRole("button", { name: copy.refresh, exact: true }).waitFor();

          await page.goto(new URL("/setting?panel=scenes", base).href, { waitUntil: "domcontentloaded" });
          const scenes = page.locator(".scene-manager").getByRole("button", { name: copy.upload, exact: true });
          await scenes.waitFor();
          await page.locator(".scene-manager").getByText(sceneName, { exact: true }).waitFor();
          const menuLabel = await page.locator(".scene-card-menu summary").getAttribute("aria-label");
          assert.ok(menuLabel?.includes(sceneName) && menuLabel?.includes(copy.manage), menuLabel || "missing scene menu label");
        } finally { await context.close(); }
      });
    }
  } finally { await browser.close(); }
});
