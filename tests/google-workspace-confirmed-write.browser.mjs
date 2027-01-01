import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { build } from "esbuild";
import { chromium } from "playwright";

const origin="https://workspace-browser-fixture.invalid";
const compiled=()=>build({absWorkingDir:process.cwd(),stdin:{
  loader:"tsx",resolveDir:process.cwd(),contents:`
    import Write from "./app/integrations/workspace/[product]/workspace-write";
    import { createRoot } from "react-dom/client";
    import { createElement } from "react";
    const product=location.pathname.endsWith("calendar")?"calendar":"gmail";
    const events=[{id:"fixture-edit-target",title:"Existing private event",start:"2026-12-30T10:00:00.000Z",end:"2026-12-30T11:00:00.000Z"}];
    createRoot(document.querySelector("#root")).render(createElement(Write,{product,events,onEventSaved:()=>{document.body.dataset.calendarSaved="yes";}}));
  `,
},bundle:true,write:false,platform:"browser",target:"chrome118",outdir:"browser-output",loader:{".css":"local-css"},
plugins:[{name:"mock-shell-boundaries",setup(plugin){
  plugin.onResolve({filter:/^@\/lib\/auth\/fetch$/},()=>({path:"auth",namespace:"fixture"}));
  plugin.onResolve({filter:/^@\/lib\/i18n\/client$/},()=>({path:"locale",namespace:"fixture"}));
  plugin.onLoad({filter:/.*/,namespace:"fixture"},({path})=>({contents:path==="auth"
    ?"export const getAuthToken=()=> 'only-browser-fixture-token'"
    :"export const useVivianLocale=()=>({locale:'en',t:value=>value})"}));
}}]});

test("actual mobile write UI requires confirmation, distinguishes a Gmail copy and stops on uncertainty", {timeout:90_000},async(t)=>{
  const result=await compiled();
  const js=result.outputFiles.find(file=>file.path.endsWith(".js")).text;
  const css=result.outputFiles.find(file=>file.path.endsWith(".css")).text + readFileSync("public/vivian-choice-drawer.css","utf8");
  const chrome=process.env.VIVIAN_TEST_BROWSER;
  const browser=await chromium.launch({
    headless:true,args:["--no-proxy-server","--host-resolver-rules=MAP * ~NOTFOUND"],
    ...(chrome?{executablePath:chrome}:existsSync(chromium.executablePath())?{}:{channel:"chrome"}),
  });
  t.after(()=>browser.close());
  const context=await browser.newContext({viewport:{width:384,height:832},locale:"en-US",timezoneId:"UTC",serviceWorkers:"block"});
  let reviewId=0;
  const drafts=new Map(),confirms=[];
  let uncertain=false;
  await context.route("**/*",async(route)=>{
    const req=route.request(),url=new URL(req.url());
    if(url.origin!==origin)return route.abort();
    if(url.pathname==="/fixture.js")return route.fulfill({contentType:"text/javascript",body:js});
    if(url.pathname.startsWith("/fixture/"))return route.fulfill({contentType:"text/html",body:`
      <html lang="en"><head><meta name="viewport" content="width=device-width, initial-scale=1"><style>
      :root{--paper:#fff;--ink:#231626;--rule:#ded2de}body{font:16px system-ui;margin:0;padding:12px;box-sizing:border-box}${css}</style></head>
      <body><main id="root"></main><script src="/fixture.js"></script></body></html>`
    });
    assert.equal(req.method(),"POST");
    assert.equal(req.headers()["authorization"],"Bearer only-browser-fixture-token");
    const routeMatch=url.pathname.match(/^\/api\/google\/workspace\/(gmail|calendar)\/write-(status|review|cancel|confirm)$/);
    assert.ok(routeMatch);
    const [,product,action]=routeMatch;
    if(action==="status")return route.fulfill({json:{available:true,connected:true}});
    const data=req.postDataJSON();
    if(action==="review"){
      const id="review-"+(++reviewId);
      drafts.set(id,data);
      return route.fulfill({json:{id,receipt:"fixture-receipt-"+reviewId,expiresAt:Date.now()+120_000,display:data}});
    }
    const input=drafts.get(data.id);
    assert.ok(input);drafts.delete(data.id);
    if(action==="cancel")return route.fulfill({json:{cancelled:true}});
    assert.equal(data.receipt,data.id.replace("review","fixture-receipt"));
    confirms.push({product,...input});
    if(uncertain)return route.fulfill({status:409,json:{code:"uncertain"}});
    if(product==="gmail")return route.fulfill({json:{verified:true,handle:"only-browser-owned-draft-opaque"}});
    return route.fulfill({json:{verified:true}});
  });
  const page=await context.newPage();
  await page.goto(origin+"/fixture/gmail");
  await page.getByLabel("To",{exact:true}).fill("recipient@example.invalid");
  await page.getByLabel("Subject",{exact:true}).fill("Review this first");
  await page.getByLabel("Message",{exact:true}).fill("Exactly the approved body.");
  const review=()=>page.getByRole("button",{name:"Review before saving"}).click();
  const confirmDraft=()=>page.getByRole("button",{name:"Confirm draft save, do not send"}).click();
  await review();
  await page.getByText("Review the exact change",{exact:true}).waitFor();
  await page.getByText("recipient@example.invalid",{exact:true}).waitFor();
  await page.getByText("Exactly the approved body.",{exact:true}).waitFor();
  assert.equal(confirms.length,0);
  await page.getByRole("button",{name:"Cancel",exact:true}).click();
  await page.getByRole("button",{name:"Review before saving"}).waitFor();
  assert.equal(confirms.length,0);
  await review();await confirmDraft();
  await page.getByText("Draft saved and verified. Nothing was sent.",{exact:true}).waitFor();
  assert.equal(confirms.length,1);
  assert.equal(await page.getByRole("button",{name:"Send",exact:true}).count(),0);

  await page.getByRole("checkbox",{name:"Save an edited copy (keep the original)",exact:true}).check();
  await page.getByLabel("Message",{exact:true}).fill("Edited draft without touching the original.");
  await review();
  await page.getByText("Creates a new edited copy. The original stays untouched.",{exact:true}).waitFor();
  uncertain=true;
  await confirmDraft();
  await page.getByText("The result could not be verified. Check in Google before trying again.",{exact:true}).waitFor();
  assert.equal(await page.getByRole("button",{name:"Review before saving"}).count(),0);
  assert.equal(confirms.length,2);
  assert.equal(confirms[1].kind,"gmail-copy");
  assert.equal(confirms[1].handle,"only-browser-owned-draft-opaque");
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);

  uncertain=false;
  await page.goto(origin+"/fixture/calendar");
  await page.getByRole("combobox",{name:"Event to save",exact:true}).click();
  await page.getByRole("option", { name: "Existing private event", exact: true }).click();
  await page.getByLabel("Event title",{exact:true}).fill("Approved Calendar edit");
  await review();
  await page.getByText("Approved Calendar edit",{exact:true}).waitFor();
  assert.equal(confirms.length,2);
  await page.getByRole("button",{name:"Confirm event save",exact:true}).click();
  await page.getByText("Event saved and verified.",{exact:true}).waitFor();
  assert.equal(confirms[2].kind,"calendar-edit");
  assert.equal(confirms[2].target,"fixture-edit-target");
  assert.equal(confirms[2].start,"2026-12-30T10:00:00.000Z");
  assert.equal(await page.locator("body").getAttribute("data-calendar-saved"),"yes");
});
