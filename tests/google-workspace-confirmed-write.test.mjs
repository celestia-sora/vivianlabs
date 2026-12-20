import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { createRequire } from "node:module";
import { build } from "esbuild";
import { consumeReview, issueReview } from "../lib/google-workspace-prod/receipts.ts";
import { config as liveConfig,writeConfig } from "../lib/google-workspace-prod/policy.ts";

const require=createRequire(import.meta.url);
const ORIGIN="https://vivianlabs.vercel.app", HOST=new URL(ORIGIN).host;
const calendarDate=(delta)=>new Date(Date.now()+delta).toISOString();
const calendarRequest=()=>({kind:"calendar-new",title:"Fixture private event",start:calendarDate(86_400_000),end:calendarDate(90_000_000)});
const mailRequest={kind:"gmail-new",to:"approved@example.invalid",title:"Exact unsent subject",body:"A draft. Don't send it."};

const settings=(product)=>{
  const p="VIVIAN_GOOGLE_"+product.toUpperCase()+"_";
  return {[p+"OWNER_ENABLED"]:"1",[p+"WRITES_ENABLED"]:"1",[p+"OWNER_EMAIL"]:"owner@example.invalid",
    [p+"CLIENT_ID"]:"fixture-"+product+".apps.googleusercontent.com",[p+"CLIENT_SECRET"]:"fixture-secret-"+product,
    [p+"VAULT_KEY"]:randomBytes(32).toString("base64")};
};
function brokerStore(){
  let row=null;
  const matches=(f)=>row!==null && Object.entries(f).every(([key,v])=>row[key]===v);
  return {putInitial:async(r)=>row={...r},find:async(f)=>matches(f)?{...row}:null,swap:async(a,b)=>{
    if(!matches(a))return false;row={...b};return true;
  },remove:async(f)=>{if(matches(f))row=null;}};
}
function approvals(){
  const rows=new Map();
  const key=(r)=>[r.owner_id,r.product,r.oauth_mode].join(":");
  const match=(x,y)=>x?.id===y.id&&x?.flow===y.flow&&x?.receipt_hash===y.receipt_hash;
  return {
    issue:async(row,now)=>{
      const k=key(row);if(rows.get(k)?.deadline>now)return false;
      rows.set(k,{...row});return true;
    },
    begin:async(row,now)=>{
      const k=key(row),pending=rows.get(k);
      if(!match(pending,row)||pending.phase!=="pending"||pending.deadline<=now)return false;
      rows.set(k,{...row});return true;
    },
    finish:async(row)=>{const k=key(row);if(match(rows.get(k),row)&&rows.get(k).phase==="running")rows.delete(k);},
    cancel:async(row,id)=>{const k=key(row);if(rows.get(k)?.id===id&&rows.get(k).phase==="pending"){rows.delete(k);return true;}return false;},
  };
}

test("sealed review requires a current exact app/owner/consent binding, expires, and cannot be replayed",async()=>{
  const env={NODE_ENV:"production",VERCEL_ENV:"production",VIVIAN_GOOGLE_WORKSPACE_WRITES_ENABLED:"1",...settings("gmail")};
  const c=writeConfig(liveConfig("gmail",env),env);
  const a={id:"fixture-owner",session:"fixture-session"};
  const l={ownerId:a.id,product:"gmail",providerSubjectHash:"fixture-google-subject",flow:"fixture-flow",
    accessToken:"fixture-only-token",version:"fixture-version",grantedScopes:["https://www.googleapis.com/auth/gmail.drafts"],expiresAt:Date.now()+300_000};
  const db=approvals(),now=Date.now();
  const review=await issueReview(c,a,l,db,mailRequest,now);
  assert.ok(review);
  assert.doesNotMatch(review.receipt,/approved@example|draft|fixture-only-token/);
  assert.deepEqual(review.display,mailRequest);
  assert.equal(await consumeReview(c,a,{...l,flow:"alien-flow"},db,review.id,review.receipt,now),null);
  assert.equal(await consumeReview(c,{...a,id:"alien-owner"},l,db,review.id,review.receipt,now),null);
  assert.equal(await consumeReview(c,a,l,db,review.id,review.receipt+".tamper",now),null);
  assert.equal(await consumeReview(c,a,l,db,review.id,review.receipt,review.expiresAt),null);
  const [one,two]=await Promise.all([consumeReview(c,a,l,db,review.id,review.receipt,now),consumeReview(c,a,l,db,review.id,review.receipt,now)]);
  assert.equal([one,two].filter(Boolean).length,1);
  await db.finish((one??two).claim);
  assert.equal(await consumeReview(c,a,l,db,review.id,review.receipt,now),null);
});

test("actual Next write routes: owner/CSRF/action gate, exact Calendar updates and safe Gmail edited copies",async()=>{
  const compiled=await build({entryPoints:["app/api/google/workspace/[product]/[action]/route.ts"],bundle:true,write:false,platform:"node",format:"cjs",packages:"external",
    plugins:[{name:"SyntheticWorkspace",setup(plugin){
      plugin.onResolve({filter:/^server-only$/},()=>({path:"marker",namespace:"fixture"}));
      plugin.onResolve({filter:/^(?:@\/lib\/google-workspace-prod\/store|\.\/store)$/},()=>({path:"store",namespace:"fixture"}));
      plugin.onResolve({filter:/^\.\/approval-store$/},()=>({path:"approvals",namespace:"fixture"}));
      plugin.onLoad({filter:/.*/,namespace:"fixture"},({path})=>({contents:path==="store"
        ?"export const workspaceStore=(product,mode,grant='read')=>globalThis.__writeTest.stores[product][mode][grant]"
        :path==="approvals"?"export const approvalStore=()=>globalThis.__writeTest.ledger":"export {}"}));
    }}]});
  const m={exports:{}};new Function("require","module","exports",compiled.outputFiles[0].text)(require,m,m.exports);const route=m.exports;
  const env={NODE_ENV:"production",VERCEL_ENV:"production",VIVIAN_GOOGLE_WORKSPACE_WRITES_ENABLED:"0",DEV_BYPASS_LOGIN:"false",
    NEXT_PUBLIC_DEV_BYPASS_LOGIN:"false",VIVIANAUTH_URL:"https://workspace-auth.example.invalid",VIVIAN_INTERNAL_TOKEN:"matrix-fixture-only",
    ...settings("calendar"),...settings("gmail")};
  const prior=Object.fromEntries(Object.keys(env).map((key)=>[key,process.env[key]]));const native=globalThis.fetch;
  const one=()=>({read:brokerStore(),write:brokerStore()});
  globalThis.__writeTest={ledger:approvals(),stores:{calendar:{testing:one(),personal:one()},gmail:{testing:one(),personal:one()}}};
  const ctx=(product,action)=>({params:Promise.resolve({product,action})});
  const path=(product,action)=>ORIGIN+"/api/google/workspace/"+product+"/"+action;
  const send=(product,action,input,opts={})=>route.POST(new Request(path(product,action),{
    method:"POST",headers:{host:HOST,origin:opts.origin??ORIGIN,authorization:"Bearer "+(opts.token??"owner-approved"),
      ...(opts.cookie?{cookie:opts.cookie}:{}),...(input!==undefined?{"Content-Type":"application/json"}:{})},
    ...(input!==undefined?{body:JSON.stringify(input)}:{}),
  }),ctx(product,action));
  const response=async(r,status)=>{const res=await r,data=await res.json();assert.equal(res.status,status,JSON.stringify(data));return data;};
  const notices=[];
  const drafts=new Map();let calendarWrites=0,gmailWrites=0,mode="valid",event;
  const savedId="fixture-event";
  const eventSnapshot=(title,start,end,version)=>({id:savedId,etag:'"'+version+'"',summary:title,visibility:"private",organizer:{self:true},status:"confirmed",eventType:"default",
    start:{dateTime:start},end:{dateTime:end}});
  const result=(json,data)=>Response.json({jsonrpc:"2.0",id:json.id,result:{content:[],structuredContent:data}});
  const errorResult=(json)=>Response.json({jsonrpc:"2.0",id:json.id,result:{isError:true,content:[{type:"text",text:"Fixture refusal"}]}});
  const toRaw=(draft)=>Buffer.from("Content-Type: text/plain; charset=UTF-8\r\n\r\n"+draft.plaintextBody).toString("base64url");
  async function connect(product,grant){
    const start=await send(product,grant==="write"?"write-start":"start");
    assert.equal(start.status,200);
    const cookie=start.headers.get("set-cookie").split(";")[0];
    const consent=new URL((await start.json()).url);
    assert.equal(consent.origin,"https://accounts.google.com");assert.equal(consent.searchParams.get("redirect_uri"),path(product,"callback"));
    assert.match(cookie,grant==="write"?/-write=/ : new RegExp(product+"="));
    const expected=product==="calendar"?(grant==="write"?"calendar.events":"calendar.events.readonly"):(grant==="write"?"gmail.drafts":"gmail.messages.readonly");
    assert.equal(consent.searchParams.get("scope"),"openid email https://www.googleapis.com/auth/"+expected);
    const q=new URLSearchParams({state:consent.searchParams.get("state"),code:product+"-"+grant});
    const returned=await route.GET(new Request(path(product,"callback")+"?"+q,{headers:{host:HOST,cookie,"sec-fetch-mode":"navigate"}}),ctx(product,"callback"));
    assert.ok(returned.headers.get("location").endsWith(grant==="write"?"oauth=write-finish":"oauth=finish"));
    await response(send(product,grant==="write"?"write-finish":"finish",undefined,{cookie}),200);
  }
  const stage=(product,data)=>response(send(product,"write-review",data),200);
  const confirm=(product,p,status=200,opts)=>response(send(product,"write-confirm",{id:p.id,receipt:p.receipt},opts),status);
  try{
    Object.assign(process.env,env);
    globalThis.fetch=async(input,init)=>{
      const url=new URL(String(input));
      if(url.origin==="https://workspace-auth.example.invalid"){
        const a=init.headers.Authorization.includes("owner-");
        return Response.json({user:{id:a?"fixture-real-owner":"visitor-id",email:a?"owner@example.invalid":"stranger@example.invalid",
          email_confirmed_at:"2026-12-20T00:00:00Z",is_anonymous:false}});
      }
      if(url.href==="https://oauth2.googleapis.com/token"){
        const code=init.body.get("code");
        assert.match(code,/^(?:calendar|gmail)-(?:read|write)$/);
        const [prod,grant]=code.split("-");
        const scope=prod==="calendar"?(grant==="write"?"calendar.events":"calendar.events.readonly"):(grant==="write"?"gmail.drafts":"gmail.messages.readonly");
        return Response.json({access_token:"fixture-access-"+code,refresh_token:"fixture-refresh-"+code,expires_in:3600,token_type:"Bearer",
          scope:"openid email https://www.googleapis.com/auth/"+scope});
      }
      if(url.href==="https://openidconnect.googleapis.com/v1/userinfo")return Response.json({sub:"owner-google-sub",email:"owner@example.invalid",email_verified:true});
      const header=new Headers(init.headers);
      assert.equal(init.redirect,"error");assert.equal(init.cache,"no-store");
      if(url.origin==="https://www.googleapis.com"){
        assert.equal(url.pathname,"/calendar/v3/calendars/primary/events/"+savedId);
        assert.equal(header.get("Authorization"),"Bearer fixture-access-calendar-write");
        if(init.method==="GET")return Response.json(event);
        assert.equal(init.method,"PATCH");assert.equal(url.searchParams.get("sendUpdates"),"none");
        assert.match(header.get("If-Match"),/^"r\d+"$/);
        if(header.get("If-Match")!==event.etag)return new Response(null,{status:412});
        const edit=JSON.parse(init.body);
        assert.deepEqual(Object.keys(edit).sort(),["end","start","summary"]);
        calendarWrites++;
        event=eventSnapshot(edit.summary,edit.start.dateTime,edit.end.dateTime,"r"+calendarWrites);
        return Response.json(event);
      }
      assert.ok(["https://calendarmcp.googleapis.com/mcp/v1self","https://gmailmcp.googleapis.com/mcp/v1self"].includes(url.href));
      const prod=url.hostname.startsWith("calendar")?"calendar":"gmail";
      const body=JSON.parse(init.body);
      if(body.method==="initialize")return Response.json({jsonrpc:"2.0",id:body.id,result:{
        protocolVersion:body.params.protocolVersion,capabilities:{tools:{}},serverInfo:{name:"fixture-write-provider",version:"1"},
      }});
      if(body.method==="notifications/initialized")return new Response(null,{status:202});
      const {name,arguments:args}=body.params;
      notices.push(name);
      if(name==="search_threads"){
        assert.equal(header.get("Authorization"),"Bearer fixture-access-gmail-read");
        return result(body,{threads:[]});
      }
      assert.equal(header.get("Authorization"),"Bearer fixture-access-"+prod+"-write");
      if(name==="create_event"){
        assert.equal(args.calendarId,"primary");assert.equal(args.visibility,"private");assert.equal(args.notificationLevel,"NONE");
        assert.equal(args.attendeeEmails,undefined);assert.equal(args.attendees,undefined);
        calendarWrites++;
        event=eventSnapshot(args.summary,args.startTime,args.endTime,"r"+calendarWrites);
        return result(body,mode==="uncertain"?{id:savedId}:event);
      }
      if(name==="create_draft"){
        assert.deepEqual(args.to,[mailRequest.to]);assert.equal(args.includeSignature,false);
        assert.equal(args.cc,undefined);assert.equal(args.bcc,undefined);assert.equal(args.attachments,undefined);
        const id="draft-"+(++gmailWrites);
        drafts.set(id,{id,messageId:"version-"+gmailWrites,subject:args.subject,toRecipients:args.to,plaintextBody:args.body});
        return result(body,{id});
      }
      if(name==="get_draft"){
        const draft=drafts.get(args.draftId);assert.ok(draft);
        if(args.messageFormat==="RAW" && draft.attachment)return errorResult(body);
        return result(body,args.messageFormat==="RAW"?{id:draft.id,messageId:draft.messageId,raw:toRaw(draft)}:draft);
      }
      assert.fail("Unexpected mutation: "+name);
    };
    assert.equal((await send("calendar","write-start")).status,404);
    assert.equal((await send("gmail","send")).status,404);
    process.env.VIVIAN_GOOGLE_WORKSPACE_WRITES_ENABLED="1";
    assert.equal((await send("gmail","write-start",undefined,{token:"visitor"})).status,404);
    assert.equal((await send("gmail","write-start",undefined,{origin:"https://else.invalid"})).status,403);
    await connect("calendar","write");
    await connect("gmail","read");
    await connect("gmail","write");
    await response(send("gmail","read"),200);
    const input=calendarRequest();
    const review=await stage("calendar",input);
    assert.equal(calendarWrites,0);
    assert.deepEqual(review.display,input);
    await confirm("calendar",review,403,{origin:"https://malicious.invalid"});
    await response(send("calendar","write-confirm",{id:review.id,receipt:review.receipt,extra:"tamper"}),400);
    assert.equal(calendarWrites,0);
    const resultA=await confirm("calendar",review);
    assert.equal(resultA.verified,true);assert.equal(resultA.title,input.title);assert.equal(calendarWrites,1);
    await confirm("calendar",review,409);assert.equal(calendarWrites,1);
    const updated={kind:"calendar-edit",target:savedId,title:"Reviewed revision",start:input.start,end:input.end};
    const stale=await stage("calendar",updated);event.etag='"r99"';
    assert.equal((await confirm("calendar",stale,409)).code,"stale");assert.equal(calendarWrites,1);
    const selected=await stage("calendar",updated);
    assert.equal((await confirm("calendar",selected)).title,updated.title);assert.equal(calendarWrites,2);
    mode="uncertain";
    const unknown=await stage("calendar",calendarRequest());
    assert.equal((await confirm("calendar",unknown,409)).code,"uncertain");
    await confirm("calendar",unknown,409);assert.equal(calendarWrites,3);mode="valid";

    const plan=await stage("gmail",mailRequest);
    assert.equal(gmailWrites,0);
    assert.equal(plan.display.body,mailRequest.body);
    assert.equal((await response(send("gmail","write-cancel",{id:plan.id}),200)).cancelled,true);
    await confirm("gmail",plan,409);
    const approved=await stage("gmail",mailRequest);
    const saved=await confirm("gmail",approved);
    assert.equal(saved.verified,true);assert.equal(saved.sent,false);
    assert.ok(saved.handle);
    const copy={...mailRequest,kind:"gmail-copy",handle:saved.handle,title:"Revised",body:"New unsent body."};
    await response(send("gmail","write-review",{...copy,handle:"xyz"}),409);
    const old=drafts.get("draft-1");old.attachment=true;
    assert.equal((await response(send("gmail","write-review",copy),503)).code,"unavailable");
    assert.equal(gmailWrites,1);old.attachment=false;
    const staleCopy=await stage("gmail",copy);old.messageId="externally-edited-version";
    assert.equal((await confirm("gmail",staleCopy,409)).code,"stale");assert.equal(gmailWrites,1);old.messageId="version-1";
    const copyApproval=await stage("gmail",copy);
    const copyReceipt=await confirm("gmail",copyApproval);
    assert.equal(copyReceipt.originalPreserved,true);assert.equal(copyReceipt.sent,false);
    assert.deepEqual(drafts.get("draft-1").plaintextBody,mailRequest.body);
    assert.deepEqual(drafts.get("draft-2").plaintextBody,copy.body);assert.equal(gmailWrites,2);
    await confirm("gmail",copyApproval,409);assert.equal(gmailWrites,2);
    await response(send("gmail","write-disconnect"),200);
    assert.deepEqual(await response(send("gmail","status"),200),{connected:true});
    assert.equal(notices.filter(name=>name==="create_draft").length,2);
    assert.ok(notices.every(n=>!n.includes("send")&&!n.includes("delete")&&n!=="update_draft"));
  }finally{
    globalThis.fetch=native;delete globalThis.__writeTest;
    for(const[k,v]of Object.entries(prior))if(v===undefined)delete process.env[k];else process.env[k]=v;
  }
});
