import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { build } from "esbuild";
import { chromium } from "playwright";

test("primary Calendar mobile view distinguishes unconnected, empty, provider failure and more; requests device-calendar dates", {timeout:60_000},async(t)=>{
  const bundled=await build({absWorkingDir:process.cwd(),stdin:{loader:"tsx",resolveDir:process.cwd(),contents:
    'import View from "./app/integrations/workspace/[product]/workspace-product";import {createRoot} from "react-dom/client";import {createElement} from "react";createRoot(document.querySelector("#root")).render(createElement(View,{product:"calendar"}));',
  },bundle:true,write:false,platform:"browser",target:"chrome118",outdir:"fixture-output",loader:{".css":"local-css"},
    plugins:[{name:"synthetic browser boundaries",setup(p){
      p.onResolve({filter:/^@\/lib\/auth\/fetch$/},()=>({namespace:"fixture",path:"auth"}));
      p.onResolve({filter:/^@\/lib\/i18n\/client$/},()=>({namespace:"fixture",path:"locale"}));
      p.onResolve({filter:/^(next\/link|\.\/gmail-send|\.\/workspace-write)$/},({path})=>({namespace:"fixture",path}));
      p.onLoad({filter:/.*/,namespace:"fixture"},({path})=>({contents:
        path==="auth"?"export const getAuthToken=()=> 'only-fixture-session'":
        path==="locale"?"export const useVivianLocale=()=>({locale:'en',label:strings=>strings[1]})":"export default function Nonessential(){return null}"}));
    }}]});
  const js=bundled.outputFiles.find(f=>f.path.endsWith(".js")).text,css=bundled.outputFiles.find(f=>f.path.endsWith(".css")).text;
  const browser=await chromium.launch({headless:true,args:["--no-proxy-server","--host-resolver-rules=MAP * ~NOTFOUND"],
    ...(existsSync(chromium.executablePath())?{}:{channel:"chrome"})});
  t.after(()=>browser.close());
  const ctx=await browser.newContext({viewport:{width:384,height:832},locale:"en-US",timezoneId:"Asia/Bangkok",serviceWorkers:"block"});
  const origin="https://calendar-browser-fixture.invalid";
  const app=origin+"/integrations/workspace/calendar";
  let connected=false;
  const ranges=[];
  const windowFor=(range,timeZone)=>({calendar:"primary",range,timeZone,calendarTimeZone:"America/Los_Angeles",
    ...(range==="today"?{firstDay:"2026-12-21",lastDay:"2026-12-21"}:
      range==="past30"?{firstDay:"2026-11-21",lastDay:"2026-12-20"}:{firstDay:"2026-12-21",lastDay:"2027-01-19"})});
  await ctx.route("**/*",async(r)=>{
    const q=r.request(),u=new URL(q.url());
    if(u.origin!==origin)return r.abort();
    if(u.pathname==="/fixture.js")return r.fulfill({contentType:"text/javascript",body:js});
    if(u.pathname==="/integrations/workspace/calendar")return r.fulfill({contentType:"text/html",body:
      '<html lang="en"><head><meta name="viewport" content="width=device-width, initial-scale=1"><style>body{margin:0;font:16px system-ui}'+css+
      '</style></head><body><div id="root"></div><script src="/fixture.js"></script></body></html>'});
    assert.equal(q.method(),"POST");assert.equal(q.headers().authorization,"Bearer only-fixture-session");
    if(u.pathname==="/api/google/workspace/calendar/status")return r.fulfill({json:{connected,calendarRange:true}});
    assert.equal(u.pathname,"/api/google/workspace/calendar/read");
    const body=q.postDataJSON();ranges.push(body);
    assert.deepEqual(Object.keys(body).sort(),["range","timeZone"]);
    assert.equal(body.timeZone,"Asia/Bangkok");
    if(body.range==="next7")return r.fulfill({status:503,json:{code:"unavailable"}});
    if(body.range==="next30")return r.fulfill({json:{connected:true,calendarWindow:windowFor(body.range,body.timeZone),
      items:[{id:"fixture-all-day",title:"Future all-day fixture",start:"2027-01-04",end:"2027-01-05"},
        {id:"fixture-timed",title:"Fixture offset event",start:"2027-01-05T10:00:00-05:00"}],moreAvailable:false}});
    return r.fulfill({json:{connected:true,calendarWindow:windowFor(body.range,body.timeZone),items:[],moreAvailable:body.range==="next90"}});
  });
  const p=await ctx.newPage();
  await p.goto(app);
  await p.getByText("Google Calendar isn't connected yet.",{exact:true}).waitFor();
  assert.equal(await p.getByText(/No events on your primary calendar/).count(),0);
  assert.equal(ranges.length,0);
  connected=true;await p.reload();
  const panel=p.getByRole("region",{name:"Primary calendar",exact:true});
  await panel.getByText("Future all-day fixture",{exact:true}).waitFor();
  assert.equal(await panel.getByRole("button",{name:"Next 30 days",exact:true}).getAttribute("aria-pressed"),"true");
  assert.equal(ranges[0].range,"next30");
  await panel.getByText("Asia/Bangkok",{exact:true}).waitFor();
  await panel.getByText("America/Los_Angeles",{exact:true}).waitFor();
  await panel.getByText(/Dec 21, 2026 – Jan 19, 2027/).waitFor();
  await panel.getByText("All day · Jan 4, 2027",{exact:true}).waitFor();
  await panel.getByText(/Jan 5, 2027, 10:00 PM/).waitFor();
  assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);
  await panel.getByRole("button",{name:"Today",exact:true}).click();
  await panel.getByText("No events on your primary calendar in this range.",{exact:true}).waitFor();
  assert.equal(await panel.getByRole("link",{name:"Open Google Calendar"}).count(),0);
  await Promise.all([p.waitForResponse(r=>r.url().endsWith("/calendar/read") && r.status()===503,{timeout:6000}),
    panel.getByRole("button",{name:"Next 7 days",exact:true}).click()]);
  const status=p.getByRole("status").filter({hasText:/load.+try again/i});
  try{await status.waitFor({timeout:6000});}catch(error){
    throw new Error("Unexpected failure view: "+await p.locator("body").innerText()+"; requests "+JSON.stringify(ranges),{cause:error});
  }
  assert.equal(await panel.getByText(/No events on your primary calendar/).count(),0);
  await panel.getByRole("button",{name:"Next 90 days",exact:true}).click();
  await panel.getByText(/no visible events on this page/).waitFor();
  await panel.getByRole("link",{name:"Open Google Calendar",exact:true}).waitFor();
  await panel.getByRole("button",{name:"Previous 30 days",exact:true}).click();
  await panel.getByText(/Nov 21, 2026 – Dec 20, 2026/).waitFor();
  assert.deepEqual(ranges.map(x=>x.range),["next30","today","next7","next90","past30"]);
});
