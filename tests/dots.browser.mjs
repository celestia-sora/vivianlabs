import assert from "node:assert/strict";
import { chromium } from "playwright";
const browser = await chromium.launch({ executablePath: process.env.VIVIAN_TEST_BROWSER });
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 840 }, serviceWorkers: "block" });
  const base = "http://127.0.0.1:3000";
  const ids = [crypto.randomUUID(), crypto.randomUUID()];
  const chats = ["ระบบ Vivian ของเรา", "ไปเที่ยวญี่ปุ่น"].map((text, i) => ({
    id: ids[i], title: text, updatedAt: 100+i, messages: [{ id: crypto.randomUUID(), from: "me", text,
      dots: [{topic: i ? "Travel" : "Vivian", quote:text}], timestamp: new Date(100+i).toISOString() }]
  }));
  await page.addInitScript(history => {
    localStorage.setItem("vivian_auth_token","dots-fixture");
    localStorage.setItem("vivian-conversations-v1",JSON.stringify(history));
  }, chats);
  let sent;
  await page.route("**/*", route => {
    const url = new URL(route.request().url());
    if (url.origin !== base) return route.abort();
    if (!url.pathname.startsWith("/api/")) return route.continue();
    if (url.pathname === "/api/chat") {
      sent = route.request().postDataJSON();
      return route.fulfill({ contentType: "application/x-ndjson", body: JSON.stringify({
        event:"reply", status:200, data:{text:"ต่อได้เลย",historySaved:true}
      })+"\n" });
    }
    if (url.pathname === "/api/conversations") return route.fulfill({json: {
      ok:true, nextOffset:null, nextCursor:null, conversations:chats.map(c=>({...c,messages:[]})), messages: chats.find(c=>c.id===url.searchParams.get("id"))?.messages ?? []
    }});
    return route.fulfill({json:{ user:{id:"fixture"}, userProfile:{displayName:"Tester", onboarded:true}, speechLanguage:"th" }});
  });
  page.on("pageerror", error => console.error(error.message));
  await page.goto(base+"/chat");
  const log = page.getByRole("log");
  await log.getByText(chats[1].title).waitFor();
  const bar = page.locator('section[aria-label="Dots"]');
  await bar.locator("button[aria-expanded]").click();
  await bar.getByRole("searchbox").fill("vivi");
  await bar.locator("button").filter({hasText:"Vivian"}).last().click();
  await bar.locator("summary").click();
  assert.equal(await log.getByText(chats[1].title).count(),0);
  await page.locator(".vs-composer input:not([type=file])").fill("ทำต่อเลย");
  await page.locator(".vs-composer input:not([type=file])").press("Enter");
  await log.getByText("ต่อได้เลย").waitFor();
  assert.equal(sent.conversationId,ids[0]);
  assert.equal(sent.dotFocus,"Vivian");
  assert.deepEqual(sent.messages.map(m=>m.content),[chats[0].title,"ทำต่อเลย"]);
  await page.locator('section[aria-label="Dots"] button').first().click();
  assert.equal(await log.locator("[data-chat-message-id]").count(),4);
  const first = log.locator("[data-chat-message-id]").first();
  await first.locator("button[aria-label]").first().click();
  await first.getByRole("textbox").fill("Orion, Vivian");
  await first.getByRole("textbox").press("Enter");
  await bar.getByRole("button", {name:/Orion/}).click();
  assert.equal(await log.locator("[data-chat-message-id]").count(),1);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
} finally { await browser.close(); }
