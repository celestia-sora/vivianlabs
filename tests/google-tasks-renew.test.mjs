import {test} from "node:test";
import assert from "node:assert/strict";
import {randomBytes} from "node:crypto";
import {broker} from "../lib/google-tasks/broker.ts";
import {config,owner,SCOPES,seal,CALLBACK} from "../lib/google-tasks/policy.ts";
const c=config({NODE_ENV:"production",VERCEL_ENV:"production",VIVIAN_TASKS_PROD_ENABLED:"1",VIVIAN_TASKS_OWNER_EMAIL:"owner@example.test",VIVIAN_TASKS_OAUTH_CLIENT_ID:"test-client.apps.googleusercontent.com",VIVIAN_TASKS_OAUTH_CLIENT_SECRET:"test-secret-000",VIVIAN_TASKS_VAULT_KEY:randomBytes(32).toString("base64")});
const a=owner(c,{id:"fixture-owner",email:c.email,email_confirmed_at:"verified"},"old-vivian-session");
const hour=3_600_000, day=24*hour;
async function fixture(handler,initialTokenExtra={},cfg=c) {
  let now=Date.parse("2026-12-20T06:00:00Z"), row=null, requests=[];
  const tick=(ms)=>{now+=ms;};
  const matches=f=>row && Object.entries(f).every(([k,v])=>row[k]===v);
  const store={put:async r=>{row=r;},find:async f=>matches(f)?row:null,remove:async f=>{if(matches(f))row=null;},
    advance:async(prev,next)=>{if(!row||row.owner_id!==prev.owner_id||row.txn!==prev.txn||row.phase!==prev.phase||Date.parse(row.expires_at)<=now)return false;row=next;return true;}};
  const fetcher=async(url,opt)=>{
    assert.equal(opt.redirect,"error");assert.equal(opt.cache,"no-store");
    if(url==="https://openidconnect.googleapis.com/v1/userinfo")return Response.json({sub:"fake",email:c.email,email_verified:true});
    assert.equal(url,"https://oauth2.googleapis.com/token");
    const fields=new URLSearchParams(opt.body);
    assert.equal(fields.has("scope"),false);
    if(fields.get("grant_type")==="authorization_code") return Response.json({token_type:"Bearer",expires_in:3600,access_token:"synthetic-first-access",refresh_token:"synthetic-first-refresh",scope:SCOPES.join(" "),...initialTokenExtra});
    assert.equal(fields.get("grant_type"),"refresh_token");
    assert.deepEqual([...fields.keys()].sort(),["client_id","client_secret","grant_type","refresh_token"]);
    requests.push(fields.get("refresh_token"));
    return handler(fields.get("refresh_token"),requests.length);
  };
  const b=broker(cfg,store,fetcher,()=>now);
  const s=await b.start(a);
  const p=new URL(s.url).searchParams;assert.equal(p.get("access_type"),"offline");assert.ok(p.get("prompt").includes("consent"));
  assert.ok(await b.returned(new URLSearchParams({code:"fixture-code",state:p.get("state")}),s.binder));
  await b.finish(a,s.binder);
  return {b,tick,store,get row(){return row;},get requests(){return requests;},now:()=>now};
}
const good=(refresh)=>Response.json({token_type:"Bearer",expires_in:3600,access_token:"synthetic-renewed-access",...(refresh?{refresh_token:refresh}:{})});
test("30-minute limit gone; same verified owner can read after re-login and Google access token expiry",async()=>{
  const f=await fixture(()=>good());f.tick(31*60_000);
  const relog={id:a.id,session:"another-vivian-session"};
  assert.equal(await f.b.status(relog),true);
  assert.equal((await f.b.lease(relog)).accessToken,"synthetic-first-access");
  assert.equal(await f.b.lease({id:"another-owner",session:a.session}),null);
  assert.equal(f.requests.length,0);
  f.tick(hour);
  assert.equal(await f.b.status(relog),true);assert.equal(f.requests.length,0); // status doesn't call Google
  assert.equal((await f.b.lease(relog)).accessToken,"synthetic-renewed-access");
  assert.equal(f.requests.length,1);
});
test("optional refresh response scope / token: inherited scope, accept rotation, persist new refresh encrypted; expiry absolute",async()=>{
  const f=await fixture((r,n)=>{assert.equal(r,n===1?"synthetic-first-refresh":"synthetic-next-refresh");return good(n===1?"synthetic-next-refresh":null);});
  const deadline=f.row.expires_at;
  f.tick(day*6);await f.b.lease(a);f.tick(hour*2);await f.b.lease(a);
  assert.equal(f.row.expires_at,deadline);
  assert.equal(f.requests.length,2);
  assert.ok(!JSON.stringify(f.row).includes("synthetic-next-refresh"));
  assert.ok(!JSON.stringify(f.row).includes("synthetic-renewed-access"));
  f.tick(day);
  assert.equal(await f.b.status(a),false);assert.equal(await f.b.lease(a),null);assert.equal(f.requests.length,2);
});
test("provider refresh expiry shorter than seven days wins and is not extended by rotation",async()=>{
  const f=await fixture(()=>Response.json({token_type:"Bearer",expires_in:3600,access_token:"synthetic-renewed-access",refresh_token_expires_in:259200}),{refresh_token_expires_in:10800});
  f.tick(hour+1);await f.b.lease(a);f.tick(2*hour);assert.equal(await f.b.lease(a),null);assert.equal(f.requests.length,1);
});
test("temporary provider outage retains grant; retry only once after cooldown",async()=>{
  const f=await fixture((_,n)=>n===1?new Response("outage",{status:503}):good());f.tick(hour+1);
  await assert.rejects(f.b.lease(a),error=>error.code==="unavailable");
  assert.equal(await f.b.status(a),true);
  await assert.rejects(f.b.lease(a),error=>error.code==="retry");assert.equal(f.requests.length,1);
  f.tick(16_000);assert.ok(await f.b.lease(a));assert.equal(f.requests.length,2);
});
test("invalid_grant or broadened/empty scope drops only current grant, requires reconnect",async()=>{
  for(const result of [()=>Response.json({error:"invalid_grant"},{status:400}),()=>Response.json({scope:SCOPES.join(" ")+" https://www.googleapis.com/auth/tasks"}),
    ()=>Response.json({scope:""}),()=>Response.json({scope:null})]){
    const f=await fixture(result);f.tick(hour+1);
    await assert.rejects(f.b.lease(a),error=>error.code==="reconnect");
    assert.equal(await f.b.status(a),false);assert.equal(await f.b.lease(a),null);assert.equal(f.requests.length,1);
  }
});
test("cross-instance concurrent refresh exchanges once; disconnect wins over in-flight rotate",async()=>{
  let complete, started;
  const gate=new Promise(resolve=>{complete=resolve;}), begin=new Promise(resolve=>{started=resolve;});
  const f=await fixture(async()=>{started();return gate;});f.tick(hour+1);
  const promise=f.b.lease(a);await begin;
  const other=broker(c,f.store,()=>assert.fail("refresh must not be replayed"),f.now);
  await assert.rejects(other.lease(a),error=>error.code==="retry");
  await other.disconnect({id:a.id,session:"another-session"});
  complete(good("replacement-refresh"));
  await assert.rejects(promise,error=>error.code==="retry");assert.equal(f.requests.length,1);assert.equal(f.row,null);
});
test("explicit reconnect cannot be overwritten by stale refresh; old access version rejected",async()=>{
  let complete,started;
  const gate=new Promise(resolve=>{complete=resolve;}), begin=new Promise(resolve=>{started=resolve;});
  const f=await fixture(async()=>{started();return gate;});
  const cached=await f.b.lease(a);const stale=f.b.lease(a,cached.txn);await begin;
  assert.equal(await f.b.current(a,cached.txn),false);
  const next=await f.b.start(a);complete(good("replacement-refresh"));
  await assert.rejects(stale,error=>error.code==="retry");
  assert.equal(f.row.phase,"pending");assert.ok(await f.b.returned(new URLSearchParams({state:new URL(next.url).searchParams.get("state"),code:"fixture-code"}),next.binder));
});
test("legacy online-only stored lease requires explicit new consent; no provider call",async()=>{
  const f=await fixture(()=>assert.fail("must not mint without offline consent"));
  const r=f.row;
  const aad=JSON.stringify([CALLBACK,c.clientId,c.email,r.owner_id,r.txn,r.session_hash,r.browser_hash,r.phase,Date.parse(r.expires_at)]);
  await f.store.put({...r,box:seal(c,aad,"synthetic-legacy-access-only")});
  assert.equal(await f.b.status(a),false);assert.equal(await f.b.lease(a),null);
});

test("a late database claim cannot start a provider request past the lock budget",async()=>{
  const f=await fixture(()=>assert.fail("do not call Google when refresh window has almost closed"));
  f.tick(hour);
  const advance=f.store.advance;
  f.store.advance=async (...args)=>{const ok=await advance(...args);f.tick(11_000);return ok;};
  await assert.rejects(f.b.lease(a),error=>error.code==="retry");
  assert.equal(f.requests.length,0);
});
test("Personal grants survive day seven but not Vivian's absolute ninety-day window",async()=>{
  const personal={...c,personalMode:true};
  const f=await fixture(()=>good("personal-rotated-refresh"),{},personal);
  assert.equal(Date.parse(f.row.expires_at)-f.now(),90*day);
  f.tick(day*8);
  assert.equal(await f.b.status(a),true);assert.equal(f.requests.length,0);
  assert.equal((await f.b.lease(a)).accessToken,"synthetic-renewed-access");assert.equal(f.requests.length,1);
  f.tick(day*82);assert.equal(await f.b.lease(a),null);assert.equal(f.requests.length,1);
});
test("Personal honors shorter expiry at original consent and on rotation",async()=>{
  const personal={...c,personalMode:true};
  const f=await fixture(()=>Response.json({token_type:"Bearer",expires_in:3600,access_token:"personal-rotated-access",
    refresh_token_expires_in:2*86400}),{refresh_token_expires_in:30*86400},personal);
  assert.equal(Date.parse(f.row.expires_at)-f.now(),30*day);
  f.tick(day*8);assert.ok(await f.b.lease(a));
  assert.equal(Date.parse(f.row.expires_at)-f.now(),2*day);
  f.tick(2*day);assert.equal(await f.b.lease(a),null);assert.equal(f.requests.length,1);
});
test("mode and client changes cannot reuse existing grants or consume pending OAuth codes",async()=>{
  const personal={...c,personalMode:true},never=()=>assert.fail("must not contact provider");
  const f=await fixture(never);
  assert.equal(await f.b.status(a),true);
  assert.equal(await broker(personal,f.store,never,f.now).lease(a),null);
  const pf=await fixture(never,{},personal);
  assert.equal(await broker(c,pf.store,never,pf.now).lease(a),null);
  assert.equal(await broker({...personal,clientId:"different.apps.googleusercontent.com"},pf.store,never,pf.now).lease(a),null);
  const s=await f.b.start(a),params=new URLSearchParams({code:"fixture-code",state:new URL(s.url).searchParams.get("state")});
  const swap=broker(personal,f.store,never,f.now);
  await assert.rejects(swap.returned(params,s.binder));assert.equal(await swap.status(a),false);
  assert.ok(await f.b.returned(params,s.binder));
  await assert.rejects(swap.finish(a,s.binder));assert.equal(await swap.status(a),false);
  assert.equal(pf.requests.length+f.requests.length,0);
});