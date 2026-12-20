import assert from "node:assert/strict";
import { test } from "node:test";
import { existsSync } from "node:fs";
import { build } from "esbuild";
import { chromium } from "playwright";

test("mobile Gmail UI shows exact outgoing content before dispatch; Google choice is one-time; recovery never resends", {timeout:90_000},async(t)=>{
  const result=await build({absWorkingDir:process.cwd(),stdin:{loader:"tsx",resolveDir:process.cwd(),contents:
    'import Send from "./app/integrations/workspace/[product]/gmail-send";import {createRoot} from "react-dom/client";import {createElement} from "react";createRoot(document.querySelector("#root")).render(createElement(Send));'
  },bundle:true,write:false,platform:"browser",target:"chrome118",outdir:"fixture-output",loader:{".css":"local-css"},plugins:[
    {name:"fake locale and authorization",setup(p){
      p.onResolve({filter:/^@\/lib\/auth\/fetch$/},()=>({namespace:"fixture",path:"auth"}));
      p.onResolve({filter:/^@\/lib\/i18n\/client$/},()=>({namespace:"fixture",path:"locale"}));
      p.onLoad({filter:/.*/,namespace:"fixture"},({path})=>({contents:path==="auth"?"export const getAuthToken=()=> 'fake-browser-token'"
        :"export const useVivianLocale=()=>({locale:'en'})"}));
    }},
  ]});
  const js=result.outputFiles.find(f=>f.path.endsWith(".js")).text;
  const css=result.outputFiles.find(f=>f.path.endsWith(".css")).text;
  const browser=await chromium.launch({headless:true,args:["--no-proxy-server","--host-resolver-rules=MAP * ~NOTFOUND"],
    ...(existsSync(chromium.executablePath())?{}:{channel:"chrome"})});
  t.after(()=>browser.close());
  const ctx=await browser.newContext({viewport:{width:384,height:832},locale:"en-US",serviceWorkers:"block"});
  const origin="https://send-browser-fixture.invalid",app=origin+"/integrations/workspace/gmail";
  let visible=true,caseState,attempts=[],seq=0,makeUncertain=false;
  await ctx.route("**/*",async(r)=>{
    const q=r.request(),u=new URL(q.url());
    if(u.origin!==origin)return r.abort(); // block entire external network, including Gmail.
    if(u.pathname==="/fixture.js")return r.fulfill({contentType:"text/javascript",body:js});
    if(u.pathname==="/integrations/workspace/gmail")return r.fulfill({contentType:"text/html",body:
      '<html lang="en"><head><meta name="viewport" content="width=device-width, initial-scale=1"><style>body{margin:12px;font:16px system-ui}'+css+
      '</style></head><body><div id="root"></div><script src="/fixture.js"></script></body></html>'});
    assert.equal(q.method(),"POST");assert.equal(q.headers().authorization,"Bearer fake-browser-token");
    const match=/^\/api\/google\/workspace\/gmail\/send-(status|review|confirm|decision|clear)$/.exec(u.pathname);assert.ok(match);
    const action=match[1],d=q.postDataJSON();
    if(action==="status")return visible?r.fulfill({json:{connected:true,previous:caseState?{id:caseState.id,stage:caseState.stage}:null}}):
      r.fulfill({status:404,json:{code:"not-available"}});
    if(action==="review"){
      assert.equal(attempts.filter(x=>x.action==="review").length,0);
      const id="fixture-"+(++seq);
      caseState={stage:"review",id,receipt:"review-"+id,expiresAt:Date.now()+120_000,display:{from:"owner@example.invalid",...d}};
      return r.fulfill({json:caseState});
    }
    assert.equal(d.id,caseState.id);
    if(action==="clear"){
      if(caseState.stage==="uncertain")assert.equal(d.action,"checked-sent");
      caseState=null;return r.fulfill({json:{cleared:true}});
    }
    assert.equal(d.receipt,caseState.receipt);
    attempts.push({action,decision:d.decision,display:caseState.display});
    if(action==="confirm"){
      if(makeUncertain){
        caseState={...caseState,stage:"uncertain"};
        return r.abort("connectionreset");
      }
      caseState={...caseState,stage:"google",receipt:"google-"+caseState.id,
        form:{title:"Google fixture confirmation",message:"Provider text: <svg onload='notExecutable()'>",allowLabel:"Allow once",denyLabel:"Don't allow"}};
      return r.fulfill({json:caseState});
    }
    caseState={...caseState,stage:d.decision==="allow-once"?"sent":"denied"};
    return r.fulfill({json:{stage:caseState.stage,id:d.id}});
  });
  const pg=await ctx.newPage();
  const section=pg.getByRole("region",{name:"Send through Gmail",exact:true});
  visible=false;await Promise.all([pg.waitForResponse(r=>r.url().endsWith("/send-status")),pg.goto(app)]);
  assert.equal(await section.count(),0);
  visible=true;await pg.reload();
  const area=()=>section.getByRole("region",{name:"Exact outgoing email",exact:true});
  const fields={to:"recipient@example.invalid",subject:"Exact subject, test only",body:"Reviewed notification.\n\nKeep line breaks and <b>literal</b> text."};
  async function enter(){
    await section.getByLabel("To",{exact:true}).fill(fields.to);
    await section.getByLabel("Subject",{exact:true}).fill(fields.subject);
    await section.getByLabel("Message",{exact:true}).fill(fields.body);
    await section.getByRole("button",{name:"Review email before sending"}).click();
    await area().getByText(fields.to,{exact:true}).waitFor();
    assert.equal(await area().locator("p[dir='auto']").textContent(),fields.body);
    await area().getByText("owner@example.invalid",{exact:true}).waitFor();
    await area().getByText(fields.subject,{exact:true}).waitFor();
  }
  await enter();
  assert.equal(attempts.length,0);
  await area().getByRole("button",{name:"Back to edit",exact:true}).click();
  await section.getByRole("button",{name:"Review email before sending"}).waitFor();
  assert.equal(attempts.length,0);
  const apply=()=>area().getByRole("button",{name:"Confirm this exact email",exact:true}).click();
  await enter();await apply();
  await area().getByText("Gmail asks for approval").waitFor();
  assert.equal(await area().locator("svg").count(),0);
  assert.equal(await area().getByRole("button",{name:/Always/}).count(),0);
  assert.equal(attempts.length,1);
  await area().getByRole("button",{name:"Don't allow",exact:true}).click();
  await section.getByText("Declined. Gmail did not send this email.").waitFor();
  assert.equal(attempts[1].decision,"deny-once");
  await section.getByRole("button",{name:"Write another email"}).click();
  await enter();await apply();await area().getByRole("button",{name:"Allow once",exact:true}).click();
  await section.getByText("Gmail confirmed the email was sent.").waitFor();
  assert.deepEqual(attempts.slice(2,4).map(x=>x.display),[{from:"owner@example.invalid",...fields},{from:"owner@example.invalid",...fields}]);
  await section.getByRole("button",{name:"Write another email"}).click();
  makeUncertain=true;await enter();await apply();
  await section.getByText("The result is unverified. Check status before starting another email.").waitFor();
  assert.equal(await section.getByRole("button",{name:"Review email before sending"}).count(),0);
  await section.getByRole("button",{name:"Check status"}).click();
  await section.getByRole("link",{name:"Open Gmail Sent"}).waitFor();
  await pg.reload();
  await section.getByRole("button",{name:"I checked Gmail Sent"}).click();
  await section.getByRole("button",{name:"Review email before sending"}).waitFor();
  assert.equal(attempts.length,5);
  assert.equal(await pg.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);
});
