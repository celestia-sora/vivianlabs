import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { build } from "esbuild";
import { chromium } from "playwright";

test("Settings and mint More card lead to the same Plugins hub, with gated status-only MCP tools", {timeout:60_000},async(t)=>{
  const companion=await readFile("app/companion.tsx","utf8"),workspace=await readFile("app/integrations/workspace/[product]/workspace-product.tsx","utf8");
  assert.equal((companion.match(/<PluginsEntry variant="settings"/g)??[]).length,1);
  assert.match(companion,/\{isSettings && <PluginsEntry variant="settings"/);
  assert.match(workspace,/id=\{product==="calendar"\?"calendar-write":"gmail-write"\}/);
  assert.match(workspace,/id="gmail-send"/);
  const bundled=await build({absWorkingDir:process.cwd(),stdin:{loader:"tsx",resolveDir:process.cwd(),contents:
    'import More from "./app/shell/more";import Plugins from "./app/integrations/plugins/plugins";import {PluginsEntry} from "./app/components/plugins-entry";import {createElement} from "react";import {createRoot} from "react-dom/client";const p=location.pathname;createRoot(document.querySelector("#root")).render(p==="/more"?createElement(More):p==="/setting"?createElement(PluginsEntry,{variant:"settings"}):createElement(Plugins));',
  },bundle:true,write:false,platform:"browser",target:"chrome118",outdir:"fixture-output",loader:{".css":"local-css"},
    plugins:[{name:"synthetic Plugins UI boundaries",setup(p){
      p.onResolve({filter:/^@\/lib\/auth\/fetch$/},()=>({namespace:"fixture",path:"auth"}));
      p.onResolve({filter:/^(next\/link|next\/navigation|\.\/shell)$/},({path})=>({namespace:"fixture",path}));
      p.onLoad({filter:/.*/,namespace:"fixture"},({path})=>({resolveDir:process.cwd(),contents:
        path==="auth"?"export const getAuthToken=()=>sessionStorage.getItem('fixture-token');":
        path==="next/navigation"?"export function useRouter(){return {push:url=>location.assign(url)}}":
        path==="next/link"?"import{createElement}from 'react';export default function Link({prefetch,children,...props}){return createElement('a',props,children)}":
        "import{createElement}from 'react';export default function Shell({children,title,right}){return createElement('div',{className:'vs-page'},title,right,children)} export function useShell(){return {canCall:true,startCall(){}}}"}));
    }}]});
  const bodyLock=(await readFile("app/globals.css","utf8")).match(/^html, body \{[^\r\n]*overflow: hidden[^\r\n]*\}/m)?.[0];
  assert.ok(bodyLock,"fixture must include Vivian’s global page scroll lock");
  const js=bundled.outputFiles.find(f=>f.path.endsWith(".js")).text,css=bodyLock+"\n"+(await readFile("app/shell/shell.css","utf8"))+"\n"+bundled.outputFiles.find(f=>f.path.endsWith(".css")).text;
  const browser=await chromium.launch({headless:true,args:["--no-proxy-server","--host-resolver-rules=MAP * ~NOTFOUND"],
    ...(existsSync(chromium.executablePath())?{}:{channel:"chrome"})});
  t.after(()=>browser.close());
  const ctx=await browser.newContext({viewport:{width:384,height:670},isMobile:true,hasTouch:true,locale:"en-US",serviceWorkers:"block"});
  const origin="https://plugins-browser-fixture.invalid";
  await ctx.addInitScript(()=>{if(!sessionStorage.getItem("started")){sessionStorage.setItem("started","1");sessionStorage.setItem("fixture-token","fixture-owner");}});
  const requests=[];
  await ctx.route("**/*",async(r)=>{
    const q=r.request(),u=new URL(q.url());
    if(u.origin!==origin)return r.abort();
    if(u.pathname==="/fixture.js")return r.fulfill({contentType:"text/javascript",body:js});
    if(["/setting","/more","/integrations/plugins"].includes(u.pathname))return r.fulfill({contentType:"text/html",body:
      '<html lang="en"><head><meta name="viewport" content="width=device-width, initial-scale=1"><style>*{box-sizing:border-box}body{margin:0;font:16px system-ui}'+css+
      '</style></head><body><div id="root"></div><script src="/fixture.js"></script></body></html>'});
    assert.equal(q.method(),"POST");assert.match(u.pathname,/^\/api\/google\/.+(?:\/|-)status$/);
    const bearer=q.headers().authorization;requests.push({path:u.pathname,bearer});
    const map={
      "/api/google/tasks/status":true,
      "/api/google/tasks/write/status":false,
      "/api/google/workspace/calendar/status":false,
      "/api/google/workspace/calendar/write-status":true,
      "/api/google/workspace/gmail/status":true,
      "/api/google/workspace/gmail/write-status":false,
      "/api/google/workspace/gmail/send-status":false,
    };
    if(bearer!=="Bearer fixture-owner" || !(u.pathname in map))return r.fulfill({status:404,json:{code:"not-available"}});
    return r.fulfill({json:{connected:map[u.pathname],neverDisplay:"fake provider content"}});
  });
  const p=await ctx.newPage();
  await p.goto(origin+"/more");
  const card=p.getByRole("link",{name:"Plugins",exact:true});
  await card.waitFor();
  assert.equal(await card.count(),1);assert.equal(await card.getAttribute("href"),"/integrations/plugins");
  assert.equal(await card.getAttribute("aria-keyshortcuts"),null);
  assert.equal(await p.getByRole("button",{name:/Google Tasks|Google Calendar|Gmail/}).count(),0);
  assert.equal(await p.getByRole("link",{name:/Google Tasks|Google Calendar|Gmail/}).count(),0);
  assert.equal(requests.length,0);
  assert.equal(await p.locator(".vs-cards").evaluate(e=>getComputedStyle(e).gridTemplateColumns.trim().split(/\s+/).length),2);
  const lay=await card.evaluate(e=>{
    const text=e.querySelector(".vs-card-label"),icon=e.querySelector(".vs-card-icon");
    const a=text.getBoundingClientRect(),b=icon.getBoundingClientRect();
    return {sameLeft:Math.abs(a.x-b.x)<2,below:b.y>a.bottom,mint:getComputedStyle(icon).backgroundColor};
  });
  assert.deepEqual(lay,{sameLeft:true,below:true,mint:"rgb(201, 241, 228)"});
  await card.click();
  await p.waitForURL(origin+"/integrations/plugins");
  await p.getByRole("heading",{name:"MCP Tools",exact:true}).waitFor();
  await p.getByRole("link",{name:/Google Tasks/}).waitFor();
  assert.equal(await p.getByRole("link",{name:/Google Tasks/}).getAttribute("href"),"/integrations/google-tasks");
  assert.equal(await p.getByRole("link",{name:/Google Calendar/}).getAttribute("href"),"/integrations/workspace/calendar");
  assert.equal(await p.getByRole("link",{name:/Gmail.*View recent/}).getAttribute("href"),"/integrations/workspace/gmail");
  assert.equal(await p.getByRole("link",{name:/Schedule task reminders/}).getAttribute("href"),"/integrations/google-tasks/schedule");
  assert.equal(await p.getByRole("link",{name:/Create and edit private events/}).getAttribute("href"),"/integrations/workspace/calendar#calendar-write");
  assert.equal(await p.getByRole("link",{name:/Save Gmail drafts/}).getAttribute("href"),"/integrations/workspace/gmail#gmail-write");
  const send=p.getByRole("link",{name:/Send email after approval/});
  assert.equal(await send.getAttribute("href"),"/integrations/workspace/gmail#gmail-send");
  const belowFold=()=>send.evaluate(e=>e.getBoundingClientRect().bottom>innerHeight);
  assert.equal(await belowFold(),true,"bottom Gmail permission must start off-screen");
  const input=await ctx.newCDPSession(p);
  await input.send("Input.dispatchTouchEvent",{type:"touchStart",touchPoints:[{x:195,y:598}]});
  for(const y of [570,520,460,385,300,220,125]){
    await input.send("Input.dispatchTouchEvent",{type:"touchMove",touchPoints:[{x:195,y}]});
  }
  await input.send("Input.dispatchTouchEvent",{type:"touchEnd",touchPoints:[]});
  await p.waitForFunction(()=>{
    const send=document.querySelector('a[href="/integrations/workspace/gmail#gmail-send"]');
    if(!send)return false;
    const r=send.getBoundingClientRect();
    return r.top>=0&&r.bottom<=innerHeight&&r.height>0;
  },undefined,{timeout:2200});
  assert.equal(await p.getByText("fake provider content").count(),0);
  assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);
  await p.getByRole("link",{name:"Settings",exact:true}).click();
  await p.waitForURL(origin+"/setting");
  assert.equal(await p.getByRole("link",{name:"Plugins",exact:true}).count(),1);
  await p.getByRole("link",{name:"Plugins",exact:true}).click();
  await p.getByRole("link",{name:/Google Calendar/}).waitFor();
  await p.evaluate(()=>sessionStorage.setItem("fixture-token","fixture-visitor"));
  await p.getByRole("button",{name:"Refresh status"}).click();
  await p.getByText("No plugins are available for this account.",{exact:true}).waitFor();
  assert.equal(await p.getByRole("link",{name:/Google Tasks|Google Calendar|Gmail/}).count(),0);
  assert.equal(requests.filter(c=>c.bearer==="Bearer fixture-visitor").length,3);
  await p.evaluate(()=>sessionStorage.removeItem("fixture-token"));
  await p.reload();
  await p.getByRole("link",{name:"Sign in",exact:true}).waitFor();
  assert.equal(requests.every(({path})=>/(?:\/|-)status$/.test(path)),true);
  await p.evaluate(()=>localStorage.setItem("vivian-app-locale","th"));
  await p.setViewportSize({width:1440,height:900});
  await p.goto(origin+"/more");
  await p.getByRole("link",{name:"ปลั๊กอิน",exact:true}).waitFor();
  assert.equal(await p.locator(".vs-cards").evaluate(e=>getComputedStyle(e).gridTemplateColumns.trim().split(/\s+/).length),2);
});
