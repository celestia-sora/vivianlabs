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
  let sent, confirmed=false;
  await page.route("**/*", route => {
    const url = new URL(route.request().url());
    if (url.origin !== base) return route.abort();
    if (!url.pathname.startsWith("/api/")) return route.continue();
    if (url.pathname === "/api/memory/lifecycle") {
      const body=route.request().postDataJSON();
      if (body.action==="open") return route.fulfill({json:{days:1,greeting:{event:"exam",after:true}}});
      assert.equal(body.find,"ญี่ปุ่น");
      if (!body.token) return route.fulfill({json:{token:"abc",messages:1,facts:1,titles:1,examples:["ไปเที่ยวญี่ปุ่น"]}});
      confirmed=true;
      const msg=chats[1].messages[0];
      msg.text="[removed]";msg.removed=true;msg.dots=[];chats[1].title="…";
      return route.fulfill({json:{ok:true,removed:[msg.id],titles:[ids[1]]}});
    }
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
  await page.getByText(/เรื่องสอบ|Exam/).waitFor();
  const bar = page.locator('section[aria-label="Dots"]');
  const menuButton = page.getByRole("button", { name: /Open menu|เปิดเมนู/ });
  await menuButton.click();
  const drawer = page.locator("#vivian-navigation");
  assert.equal(await drawer.getByRole("button").count(), 4, "the drawer only contains navigation");
  assert.equal(await drawer.getByText(/Chat history|ประวัติแชต/).count(), 0);
  assert.equal(await drawer.getByText(chats[1].title).count(), 0);
  await page.keyboard.press("Escape");
  await bar.locator("button[aria-expanded]").click({ trial: true });
  const barBox = await bar.boundingBox();
  const logBox = await log.boundingBox();
  const composerBox = await page.locator(".vs-composer").boundingBox();
  assert.ok(logBox.y >= barBox.y + barBox.height - 1, "the timeline cannot overlap the Dots toolbar");
  assert.ok(logBox.y + logBox.height <= composerBox.y + 1, "the timeline cannot overlap the composer");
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
  await bar.locator("button").first().click();
  const composer=page.locator(".vs-composer input:not([type=file])");
  await composer.fill("Vivian ลืมทุกอย่างเกี่ยวกับญี่ปุ่นได้ไหม");
  await composer.press("Enter");
  const panel=page.locator("fieldset").filter({has:page.locator("select")});
  await panel.locator("button[type=submit]").click();
  await panel.getByText(/ไปเที่ยวญี่ปุ่น/).waitFor();
  assert.equal(confirmed,false);
  assert.equal(sent.messages.at(-1).content,"ทำต่อเลย");
  await panel.getByRole("button",{name:/ยืนยันลบถาวร|Delete permanently/}).click();
  await panel.getByRole("status").waitFor();
  assert.equal(confirmed,true);
  assert.equal(await log.getByText("ไปเที่ยวญี่ปุ่น").count(),0);
  assert.equal(await page.evaluate(()=>localStorage.getItem("vivian-conversations-v1").includes("ญี่ปุ่น")),false);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
  await page.goto(base+"/more");
  await page.locator(".vs-card").first().waitFor();
  assert.equal(await page.getByRole("button", {name:/Chat history|ประวัติแชต/}).count(),0);
} finally { await browser.close(); }
