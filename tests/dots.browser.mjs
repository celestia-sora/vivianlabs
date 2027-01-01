import assert from "node:assert/strict";
import { chromium } from "playwright";
const browser = await chromium.launch({ executablePath: process.env.VIVIAN_TEST_BROWSER });
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 840 }, isMobile: true, hasTouch: true, serviceWorkers: "block" });
  const base = process.env.VIVIAN_TEST_BASE ?? "http://127.0.0.1:3000";
  const ids = [crypto.randomUUID(), crypto.randomUUID()];
  const chats = ["ระบบ Vivian ของเรา", "ไปเที่ยวญี่ปุ่น"].map((text, i) => ({
    id: ids[i], title: text, updatedAt: 100+i, messages: [{ id: crypto.randomUUID(), from: "me", text,
      dots: [{topic: i ? "Travel" : "Vivian", quote:text}], timestamp: new Date(100+i).toISOString() }]
  }));
  await page.addInitScript(history => {
    localStorage.setItem("vivian_auth_token","dots-fixture");
    localStorage.setItem("vivian-conversations-v1",JSON.stringify(history));
  }, chats);
  let sent, confirmed=false, frequency=1, deleted=0;
  await page.route("**/*", route => {
    const url = new URL(route.request().url());
    if (url.origin !== base) return route.abort();
    if (!url.pathname.startsWith("/api/")) return route.continue();
    if (url.pathname === "/api/scenes") return route.fulfill({json:{
      scenes:[], preferences:{activeSceneId:null, autoScene:false, preset:"day", revision:"fixture"},
    }});
    if (url.pathname === "/api/models") return route.fulfill({json:{models:[], tier:"free", preference:null}});
    if (url.pathname === "/api/memory") {
      if (route.request().method() === "DELETE") {
        const body = route.request().postDataJSON();
        assert.equal(body.id, 42);
        deleted++;
        return route.fulfill({json:{ok:true}});
      }
      return route.fulfill({json:{memories:[{id:42, memory:"Fixture memory", category:"general", importance:3}]}});
    }
    if (url.pathname === "/api/memory/lifecycle") {
      const body=route.request().postDataJSON();
      if (body.action==="open") return route.fulfill({json:{days:frequency,greeting:{event:"exam",after:true}}});
      if (body.action==="frequency") { frequency=body.days; return route.fulfill({json:{ok:true}}); }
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
  page.setDefaultTimeout(8000);
  page.on("pageerror", error => console.error(error.message));
  await page.goto(base+"/chat");
  const log = page.getByRole("log");
  await log.getByText(chats[1].title).waitFor();
  await page.getByText(/เรื่องสอบ|Exam/).waitFor();
  const bar = page.locator('section[aria-label="Dots"]');
  assert.equal(await page.locator("#vivian-navigation, [aria-controls='vivian-navigation']").count(), 0);
  await bar.locator("button[aria-expanded]").click({ trial: true });
  const barBox = await bar.boundingBox();
  const logBox = await log.boundingBox();
  const composerBox = await page.locator(".vs-composer").boundingBox();
  assert.ok(logBox.y >= barBox.y + barBox.height - 1, "the timeline cannot overlap the Dots toolbar");
  assert.ok(logBox.y + logBox.height <= composerBox.y + 1, "the timeline cannot overlap the composer");
  await bar.locator("button[aria-expanded]").click();
  const topicsDrawer = page.getByRole("dialog", { name: "Dots" });
  await topicsDrawer.getByRole("searchbox").fill("vivi");
  await topicsDrawer.getByRole("button", {name:/Vivian/}).click();
  await topicsDrawer.waitFor({ state: "hidden" });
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
  const panel = page.locator("fieldset").filter({ has: page.getByRole("combobox") });
  const frequencyChoice = panel.getByRole("combobox", { name: /On-open check-ins|ให้ Vivian ทัก/ });
  await frequencyChoice.tap();
  await page.getByRole("option", { name: /At most weekly|ไม่เกินสัปดาห์ละครั้ง/ }).tap();
  await frequencyChoice.getByText(/At most weekly|ไม่เกินสัปดาห์ละครั้ง/).waitFor();
  assert.equal(frequency, 7);
  const action = panel.getByRole("combobox", { name: /Memory action|จัดการความจำแบบไหน/ });
  await action.press("ArrowDown");
  const actionList = page.getByRole("listbox", { name: /Memory action|จัดการความจำแบบไหน/ });
  await actionList.waitFor();
  await page.keyboard.press("Escape");
  await actionList.waitFor({ state: "hidden" });
  await action.tap();
  await page.getByRole("option", { name: /Correct across topics|แก้ไขทุกหัวข้อ/ }).tap();
  await panel.locator("input").nth(1).waitFor();
  await action.tap();
  await page.getByRole("option", { name: /Forget across topics|ลืมทุกหัวข้อ/ }).tap();
  assert.equal(await page.locator("select").count(), 0);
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
  await page.goto(base+"/setting?panel=memories");
  await page.getByText("Fixture memory").waitFor();
  const deleteButton = page.getByRole("button", { name: /^(Delete|ลบ)$/ });
  await deleteButton.click();
  const confirmation = page.getByRole("alertdialog", { name: /^(Delete|ลบ)$/ });
  await confirmation.waitFor();
  assert.equal(deleted, 0);
  await confirmation.getByRole("button", { name: /^(Cancel|ยกเลิก)$/ }).click();
  await confirmation.waitFor({ state: "hidden" });
  assert.equal(deleted, 0);
  await deleteButton.click();
  await confirmation.getByRole("button", { name: /^(Delete|ลบ)$/ }).click();
  await page.getByText("Fixture memory").waitFor({ state: "hidden" });
  assert.equal(deleted, 1);
} finally { await browser.close(); }
