import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { test } from "node:test";
import { makeBroker } from "../lib/google-workspace-prod/broker.ts";
import { config, sameHost, verifiedOwner, TOKEN, USERINFO } from "../lib/google-workspace-prod/policy.ts";
import { SERVICES, ORIGIN, callback } from "../lib/google-workspace-prod/services.ts";
import { readWorkspace } from "../lib/google-workspace-prod/read.ts";
import { prepareWrite } from "../lib/google-workspace-prod/write-plan.ts";

const owner={id:"owner-fixture",session:"pinned-login"};
const laterLogin={...owner,session:"new-login"};
const envFor=(service)=>{
  const p="VIVIAN_GOOGLE_"+service.toUpperCase()+"_";
  return {NODE_ENV:"production",VERCEL_ENV:"production",[p+"OWNER_ENABLED"]:"1",[p+"OWNER_EMAIL"]:"fixture@example.invalid",
    [p+"CLIENT_ID"]:"fixture-"+service+".apps.googleusercontent.com",[p+"CLIENT_SECRET"]:"fixture-secret-"+service,
    [p+"VAULT_KEY"]:randomBytes(32).toString("base64")};
};
const match=(record,filter)=>record!==null && Object.entries(filter).every(([key,value])=>record[key]===value);
function memory() {
  let row=null;
  return { db:{putInitial:async(r)=>{row={...r};},find:async(f)=>match(row,f)?{...row}:null,
    swap:async(prev,next)=>{if(!match(row,prev))return false;row={...next};return true;},
    remove:async(f)=>{if(match(row,f))row=null;}}, current:()=>row };
}
const scopes=(product)=>"openid https://www.googleapis.com/auth/userinfo.email "+SERVICES[product].scope;
const user=(email="fixture@example.invalid",sub="fixture-sub")=>Response.json({sub,email,email_verified:true});
const token=(product,extra={})=>Response.json({token_type:"Bearer",expires_in:3600,access_token:"only-fixture-access-token",scope:scopes(product),...extra});
async function authorize(b,a=owner) {
  const s=await b.start(a);
  const auth=new URL(s.url);
  const q=new URLSearchParams({state:auth.searchParams.get("state"),code:"fixture-code"});
  assert.equal(await b.returnedFromGoogle(q,s.binder),true);
  await b.finish(a,s.binder);
  return s;
}

test("owner access, distinct provider config, hard production host and browser origin",()=>{
  const cal=envFor("calendar"),gmail=envFor("gmail"), ownerGoogle=cal.VIVIAN_GOOGLE_CALENDAR_OWNER_EMAIL;
  const both={...cal,...gmail};
  const c=config("calendar",both);
  assert.ok(c);assert.ok(config("gmail",both));
  assert.equal(config("calendar",{...both,VERCEL_ENV:"preview"}),null);
  assert.equal(config("calendar",{...both,NEXT_PUBLIC_DEV_BYPASS_LOGIN:"true"}),null);
  assert.equal(config("calendar",{...both,VIVIAN_GOOGLE_GMAIL_VAULT_KEY:both.VIVIAN_GOOGLE_CALENDAR_VAULT_KEY}),null);
  assert.equal(config("calendar",{...both,VIVIAN_GOOGLE_GMAIL_CLIENT_ID:both.VIVIAN_GOOGLE_CALENDAR_CLIENT_ID}),null);
  const profile={id:owner.id,email:ownerGoogle,email_confirmed_at:"2026-12-20T00:00:00Z",is_anonymous:false};
  assert.ok(verifiedOwner(c,profile,"real-fixture-session"));
  assert.equal(verifiedOwner(c,{...profile,email:"another@example.invalid"},"real-fixture-session"),null);
  assert.equal(verifiedOwner(c,{...profile,is_anonymous:true},"real-fixture-session"),null);
  assert.equal(verifiedOwner(c,{...profile,email_confirmed_at:null},"real-fixture-session"),null);
  assert.equal(verifiedOwner(c,profile,"dev-bypass"),null);
  const h={host:"vivianlabs.vercel.app",origin:ORIGIN,"sec-fetch-site":"same-origin"};
  assert.equal(sameHost(new Request(ORIGIN+"/route",{method:"POST",headers:h})),true);
  assert.equal(sameHost(new Request(ORIGIN+"/route",{method:"POST",headers:{...h,origin:"https://wrong.invalid"}})),false);
  assert.equal(sameHost(new Request(callback("calendar"),{headers:{host:h.host,"sec-fetch-site":"cross-site","sec-fetch-mode":"navigate"}}),true),true);
});

test("offline exact grant: browser-bound OAuth, saved grant survives Vivian session rotation and keeps provider lists distinct",async()=>{
  const c=config("calendar",envFor("calendar"));let now=Date.now();
  const {db,current}=memory();const calls=[];
  const b=makeBroker(c,db,async(u,i)=>{
    calls.push(String(u));
    assert.equal(i.redirect,"error");
    if(u===TOKEN) {
      assert.equal(i.body.get("grant_type"),"authorization_code");
      assert.equal(i.body.get("redirect_uri"),callback("calendar"));
      assert.match(i.body.get("code_verifier"),/^[\w-]{43}$/);
      return token("calendar",{refresh_token:"only-fixture-refresh-token"});
    }
    assert.equal(u,USERINFO);return user();
  },()=>now);
  const {url,binder}=await b.start(owner);const auth=new URL(url);
  assert.equal(auth.searchParams.get("access_type"),"offline");
  assert.equal(auth.searchParams.get("include_granted_scopes"),"false");
  assert.match(auth.searchParams.get("prompt"),/consent/);
  assert.equal(auth.searchParams.get("scope"),"openid email "+SERVICES.calendar.scope);
  const q=new URLSearchParams({state:auth.searchParams.get("state"),code:"fixture-code"});
  assert.equal(await b.returnedFromGoogle(q,"x".repeat(43)),false);
  assert.equal(await b.returnedFromGoogle(q,binder),true);
  assert.equal(await b.returnedFromGoogle(q,binder),false);
  await assert.rejects(()=>b.finish(laterLogin,binder),{code:"expired"});
  await b.finish(owner,binder);
  assert.equal(current().session_hash,null);
  assert.equal(current().browser_hash,null);
  assert.doesNotMatch(JSON.stringify(current()),/only-fixture-refresh-token|only-fixture-access-token/);
  now+=45*60_000;
  const l=await b.lease(laterLogin);assert.equal(l.ownerId,owner.id);assert.equal(l.product,"calendar");
  assert.deepEqual(calls,[TOKEN,USERINFO]);
  assert.equal(await b.lease({...laterLogin,id:"some-other"}),null);
  const foreign=makeBroker({...c,product:"gmail"},db,async()=>assert.fail("cross-provider box cannot get provider I/O"),()=>now);
  await assert.rejects(()=>foreign.lease(laterLogin));
  await b.disconnect(laterLogin);
  assert.equal(await b.lease(owner),null);
});

test("refresh only on use, one CAS, exact returned scopes, token rotation, and invalid_grant clears only that app",async()=>{
  const c=config("gmail",envFor("gmail"));let now=Date.now(), ask=0, phase="waiting";
  const {db,current}=memory();
  let nextEntered=()=>{},resolveRefresh=()=>{};
  const entered=new Promise((resolve)=>{nextEntered=resolve;});
  const pending=new Promise((resolve)=>{resolveRefresh=resolve;});
  const b=makeBroker(c,db,async(u,i)=>{
    if(u===USERINFO)return user();
    assert.equal(u,TOKEN);
    if(i.body.get("grant_type")==="authorization_code") return token("gmail",{refresh_token:"first-fixture-refresh",expires_in:300});
    assert.equal(i.body.get("grant_type"),"refresh_token");
    ask++;
    if(phase==="waiting") {
      assert.equal(i.body.get("refresh_token"),"first-fixture-refresh");
      nextEntered();await pending;
      return token("gmail",{access_token:"fixture-renewed-access",refresh_token:"rotated-fixture-refresh",expires_in:300});
    }
    assert.equal(i.body.get("refresh_token"),"rotated-fixture-refresh");
    if(phase==="temporary") return Response.json({error:"temporarily_unavailable"},{status:503});
    return Response.json({error:"invalid_grant"},{status:400});
  },()=>now);
  await authorize(b);
  now+=4*60_000;
  assert.equal(await b.status(laterLogin),true);
  assert.equal(ask,0);
  now+=60_000;
  const first=b.lease(laterLogin);await entered;
  await assert.rejects(()=>b.lease(laterLogin),{code:"busy"});assert.equal(ask,1);
  resolveRefresh();
  assert.equal((await first).accessToken,"fixture-renewed-access");
  now+=5*60_000;phase="temporary";
  await assert.rejects(()=>b.lease(laterLogin),{code:"unavailable"});assert.equal(current().phase,"lease");
  phase="revoked";
  await assert.rejects(()=>b.lease(laterLogin),{code:"reconnect"});assert.equal(current(),null);
});

test("refuses missing renewable grant, verifies matching identity, and respects provider grant expiry independently",async()=>{
  const c=config("calendar",envFor("calendar"));let behavior="missing",now=Date.now();
  const {db,current}=memory();
  const b=makeBroker(c,db,async(u,i)=>{
    if(u===TOKEN) {
      assert.equal(i.body.get("grant_type"),"authorization_code");
      return token("calendar",behavior==="missing"?{}:{refresh_token:"renewable-fixture-only",refresh_token_expires_in:7*86400});
    }
    return behavior==="wrong"?user("wrong@example.invalid"):user();
  },()=>now);
  await assert.rejects(()=>authorize(b),{code:"offline-required"});assert.equal(current(),null);
  behavior="wrong";
  await assert.rejects(()=>authorize(b),{code:"account"});assert.equal(current(),null);
  behavior="valid";
  await authorize(b);
  now+=7*86400*1000+1;
  assert.equal(await b.status(laterLogin),false);assert.equal(current(),null);
});

test("read broker exposes only fixed scope and capped records; write preparation never grants or sends",async()=>{
  const l={product:"gmail",ownerId:owner.id,accessToken:"fixture-access-only",expiresAt:Date.now()+300_000,flow:"flow",version:"version",
    grantedScopes:[SERVICES.gmail.scope]};
  const fake=async(input,init)=>{
    assert.equal(String(input),SERVICES.gmail.endpoint);assert.equal(init.redirect,"error");
    const body=JSON.parse(init.body);
    if(body.method==="initialize") return Response.json({jsonrpc:"2.0",id:body.id,result:{
      protocolVersion:body.params.protocolVersion,capabilities:{tools:{}},serverInfo:{name:"fixture",version:"1"},
    }});
    if(body.method==="notifications/initialized") return new Response(null,{status:202});
    assert.equal(body.params.name,"search_threads");assert.equal(body.params.arguments.pageSize,5);
    return Response.json({jsonrpc:"2.0",id:body.id,result:{content:[],structuredContent:{threads:[
      {id:"fixture",messages:[{subject:"Visible",date:"2026-12-20",plaintextBody:"Private",snippet:"Excluded",sender:"owner@example.invalid"}]},
    ]}}});
  };
  assert.deepEqual(await readWorkspace(owner.id,l,fake),{ok:true,items:[{id:"fixture",title:"Visible",date:"2026-12-20"}],moreAvailable:false});
  assert.deepEqual(await readWorkspace("wrong-owner",l,async()=>assert.fail("wrong boundary")),{ok:false,code:"reconnect"});
  assert.deepEqual(await readWorkspace(owner.id,{...l,grantedScopes:["https://mail.google.com/"]},async()=>assert.fail("too broad")),{ok:false,code:"reconnect"});
  const c={product:"gmail",mayPlanWrites:true};
  const draft={kind:"gmail-draft",to:"recipient@example.invalid",title:"Preview",body:"Draft body"};
  assert.equal(prepareWrite({...c,mayPlanWrites:false},draft),null);
  assert.equal(prepareWrite(c,{...draft,kind:"gmail-send"}),null);
  assert.equal(prepareWrite(c,{...draft,bcc:"undisclosed@example.invalid"}),null);
  assert.deepEqual(prepareWrite(c,draft).exactArgs,{to:[draft.to],subject:draft.title,body:draft.body,includeSignature:false});
  const time=Date.now();
  const event={kind:"calendar-edit",title:"Planned",start:new Date(time+60_000).toISOString(),end:new Date(time+70_000).toISOString()};
  const trusted={id:"existing-owner-event",version:"fixture-update",providerCalendar:"primary",organizerSelf:true,attendeeCount:1,
    recurring:false,isTimed:true,confirmed:true};
  assert.equal(prepareWrite({product:"calendar",mayPlanWrites:true},event,trusted,time),null);
  const allowed=prepareWrite({product:"calendar",mayPlanWrites:true},event,{...trusted,attendeeCount:0},time);
  assert.equal(allowed.exactArgs.notificationLevel,"NONE");assert.equal(allowed.expectedProviderVersion,trusted.version);
});

test("Personal mode is additive and caps authorization at consent plus 90 days or a shorter Google expiry",async()=>{
  const env={...envFor("calendar"),VIVIAN_GOOGLE_CALENDAR_PERSONAL_MODE:"1"};
  assert.equal(config("calendar",env),null);
  env.VIVIAN_GOOGLE_CALENDAR_PERSONAL_CLIENT_ID="fixture-personal-calendar.apps.googleusercontent.com";
  env.VIVIAN_GOOGLE_CALENDAR_PERSONAL_CLIENT_SECRET="fixture-only-personal-calendar";
  const c=config("calendar",env);
  assert.equal(c.mode,"personal");
  assert.equal(c.clientId,env.VIVIAN_GOOGLE_CALENDAR_PERSONAL_CLIENT_ID);
  const testing=config("calendar",{...env,VIVIAN_GOOGLE_CALENDAR_PERSONAL_MODE:"0"});
  assert.equal(testing.mode,"testing");assert.equal(testing.clientId,env.VIVIAN_GOOGLE_CALENDAR_CLIENT_ID);
  const day=24*60*60_000;
  for(const earlier of [false,true]){
    let now=Date.now(), refreshCalls=0;
    const {db}=memory();
    const broker=makeBroker(c,db,async(u,i)=>{
      if(u===USERINFO) return user();
      assert.equal(i.body.get("client_id"),env.VIVIAN_GOOGLE_CALENDAR_PERSONAL_CLIENT_ID);
      if(i.body.get("grant_type")==="authorization_code") return token("calendar",{refresh_token:"fixture-only-personal-refresh",...(earlier?{refresh_token_expires_in:30*day/1000}:{})});
      refreshCalls++;
      return token("calendar",{refresh_token_expires_in:120*day/1000,access_token:"fixture-personal-renewed"});
    },()=>now);
    await authorize(broker);
    const wrongMode=makeBroker({...c,mode:"testing"},db,async()=>assert.fail("mode swap must not grant client capability"),()=>now);
    await assert.rejects(()=>wrongMode.status(laterLogin));
    now+=(earlier?29:89)*day;
    assert.equal((await broker.lease(laterLogin)).accessToken,"fixture-personal-renewed");
    assert.equal(refreshCalls,1);
    now+=day;
    assert.equal(await broker.lease(laterLogin),null);
    assert.equal(refreshCalls,1);
  }
});
