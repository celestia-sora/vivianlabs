import assert from "node:assert/strict";
import {existsSync} from "node:fs";
import {test} from "node:test";
import {chromium} from "playwright";

const base=new URL(process.env.VIVIAN_TEST_BASE);
assert.equal(base.protocol,"http:");
assert.equal(base.hostname,"127.0.0.1");
test("chat Google connector fixture: explicit reads only, correct date contract, no persistence, non-owner hidden",async()=>{
  const browser=await chromium.launch({headless:true,...(process.env.VIVIAN_TEST_BROWSER ? { executablePath: process.env.VIVIAN_TEST_BROWSER } : existsSync(chromium.executablePath())?{}:{channel:"chrome"})});
  try{
    const context=await browser.newContext({viewport:{width:384,height:832},isMobile:true,hasTouch:true,timezoneId:"Asia/Bangkok",serviceWorkers:"block"});
    const connectorCalls=[], ordinary=[], saves=[];
    let calendarRange=true, owner=true;
    const rawTask="PRIVATE TASK <not-an-element>", rawMail="PRIVATE MAIL SUBJECT", rawDay="PRIVATE TODAY EVENT", rawOther="PRIVATE NEXT EVENT";
    await context.route("**/*", async route=>{
      const req=route.request(),url=new URL(req.url());
      if(url.origin!==base.origin)return route.abort();
      if(!url.pathname.startsWith("/api/"))return req.method()==="GET"?route.continue():route.abort();
      if(url.pathname==="/api/conversations"){
        if(req.method()==="PUT"){saves.push(req.postData());return route.fulfill({json:{ok:true}});}
        return route.fulfill({json:{conversations:[],messages:[],nextOffset:null,nextCursor:null,...(owner?{connectorAvailability:["tasks","gmail","calendar"]}:{})}});
      }
      if(url.pathname==="/api/voice/preferences")return route.fulfill({json:{speechLanguage:"en"}});
      if(url.pathname==="/api/chat"){
        ordinary.push(req.postData());
        return route.fulfill({contentType:"application/x-ndjson",body:JSON.stringify({event:"reply",status:200,data:{text:"Ordinary fixture reply",historySaved:true}})+"\n"});
      }
      if(!url.pathname.startsWith("/api/google/"))return route.abort();
      connectorCalls.push([url.pathname,req.postData()]);
      assert.equal(req.method(),"POST");assert.equal(req.headers().authorization,"Bearer fixture-owner-no-real-data");
      if(url.pathname.endsWith("/status"))return route.fulfill({json:{connected:true,...(url.pathname.includes("/calendar/")&&calendarRange?{calendarRange:true}:{})}});
      if(url.pathname==="/api/google/tasks/read")return route.fulfill({json:{connected:true,tasks:[{title:rawTask,notes:"strip this task note"}]}});
      if(url.pathname==="/api/google/workspace/gmail/read")return route.fulfill({json:{connected:true,items:[{title:rawMail,body:"strip this email body",date:"2026-12-20"}]}});
      if(url.pathname==="/api/google/workspace/calendar/read"){
        assert.equal(calendarRange,true);
        const range=req.postDataJSON().range;
        assert.ok(["today","afterToday7"].includes(range));
        assert.deepEqual(req.postDataJSON(),{range,timeZone:"Asia/Bangkok"});
        const today=range==="today", firstDay=today?"2026-12-20":"2026-12-21";
        return route.fulfill({json:{connected:true,items:[{title:today?rawDay:rawOther,start:firstDay}],calendarWindow:{
          calendar:"primary",range,timeZone:"Asia/Bangkok",firstDay,lastDay:today?firstDay:"2026-12-27"}}});
      }
      assert.fail("not a read-only action: "+url.pathname);
    });
    await context.addInitScript(()=>{
      localStorage.setItem("vivian_auth_token","fixture-owner-no-real-data");
      localStorage.setItem("vivian-app-locale","en");
    });
    const page=await context.newPage();
    const logs=[];page.on("console",m=>logs.push(m.text()));
    await page.goto(new URL("/chat",base).href);
    const input=page.locator(".vs-composer input:not([type=file])");
    const launcher=page.getByRole("button",{name:"Google connectors",exact:true});
    await launcher.waitFor();
    assert.equal(connectorCalls.length,0);
    const pane=page.locator("[data-chat-connector-panel]");
    const command=async text=>{await input.fill(text);await input.press("Enter");};
    await command("tell me about Google Tasks");
    await page.getByRole("log").getByText("Ordinary fixture reply",{exact:true}).waitFor();
    assert.equal(connectorCalls.length,0);assert.equal(ordinary.length,1);
    await command("ดูงาน Google Tasks");
    await pane.getByText(rawTask,{exact:true}).waitFor();
    assert.deepEqual(connectorCalls,[["/api/google/tasks/read",null]]);
    assert.equal(await pane.locator("not-an-element").count(),0);
    assert.equal(await pane.getByText("strip this task note").count(),0);
    assert.equal(await page.getByRole("log").getByText(rawTask).count(),0);
    await command("วันนี้มีนัดอะไร?");
    await pane.getByText(rawDay,{exact:true}).waitFor();
    await command("วันนี้มีนัดอะไรหรอ");
    await pane.getByText(rawDay,{exact:true}).waitFor();
    await command("มีนัดอะไรวันอื่นไหม");
    await pane.getByText(rawOther,{exact:true}).waitFor();
    assert.equal(ordinary.length,1);
    const before=connectorCalls.length;
    calendarRange=false;
    await command("วันนี้มีนัดอะไร?");
    await pane.getByText("This chat can’t read that date range.",{exact:false}).waitFor();
    assert.deepEqual(connectorCalls.slice(before),[["/api/google/workspace/calendar/status",null]]);
    await command("show my latest emails");
    await pane.getByText(rawMail,{exact:true}).waitFor();
    assert.equal(await pane.getByText("strip this email body").count(),0);
    await command("send an email");
    await pane.getByText("Nothing has been done.",{exact:false}).waitFor();
    assert.equal(connectorCalls.at(-1)[0],"/api/google/workspace/gmail/read");
    await pane.getByRole("button",{name:"Close Google results"}).click();
    const beforeStatus=connectorCalls.length;
    await launcher.click();
    await pane.getByText("Google Tasks · Connected",{exact:true}).waitFor();
    assert.equal(connectorCalls.length-beforeStatus,3);
    assert.ok(connectorCalls.slice(beforeStatus).every(([p])=>p.endsWith("/status")));
    await page.keyboard.press("Escape");
    await pane.waitFor({ state: "hidden" });
    await command("hello after connector");
    await page.getByRole("log").getByText("hello after connector",{exact:true}).waitFor();
    await pane.waitFor({state:"hidden"});
    assert.equal(ordinary.length,2);
    const present=await page.evaluate(()=>JSON.stringify(Object.assign({},localStorage)));
    for(const privateText of [rawMail,rawTask,rawDay,rawOther])assert.ok(![...ordinary,...saves,...logs,present].join(" ").includes(privateText));
    const priorCalls=connectorCalls.length;
    owner=false;
    await page.reload();
    await input.waitFor();
    await command("ดูงาน Google Tasks");
    await pane.getByText("This connector isn’t available in this chat.",{exact:true}).waitFor();
    assert.equal(await launcher.count(),0);
    assert.equal(connectorCalls.length,priorCalls);
  }finally{await browser.close();}
});
