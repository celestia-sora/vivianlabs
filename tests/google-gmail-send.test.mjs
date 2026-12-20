import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { createRequire } from "node:module";
import { build } from "esbuild";
import { callGmailSend } from "../lib/google-workspace-prod/gmail-send-mcp.ts";
import { config, gmailSendConfig, grantScopes, opaque } from "../lib/google-workspace-prod/policy.ts";
import { ORIGIN, GMAIL_SEND_SCOPE } from "../lib/google-workspace-prod/services.ts";
import { claimSend, pauseSend, sendPublicState, stageSend } from "../lib/google-workspace-prod/gmail-send-review.ts";

const only={to:"recipient@example.invalid",subject:"Fixture only",body:"Exactly the allowed body.\n\n<not markup> ทดสอบ 🙂 "};
const arg={to:[only.to],subject:only.subject,body:only.body,includeSignature:false};
const owner="fixture-owner", email="owner@example.invalid";
const main="https://gmailmcp.googleapis.com/mcp/v1";
const state='{"elicitationId":"fixture","requestBinding":"raw-opaque-state"}';
const env={NODE_ENV:"production",VERCEL_ENV:"production",VIVIAN_GOOGLE_WORKSPACE_WRITES_ENABLED:"1",VIVIAN_GOOGLE_GMAIL_SEND_ENABLED:"1",
  DEV_BYPASS_LOGIN:"false",NEXT_PUBLIC_DEV_BYPASS_LOGIN:"false",VIVIANAUTH_URL:"https://fixture-workspace-auth.example.invalid",
  VIVIAN_INTERNAL_TOKEN:"fixture-only",VIVIAN_GOOGLE_GMAIL_OWNER_ENABLED:"1",VIVIAN_GOOGLE_GMAIL_WRITES_ENABLED:"1",
  VIVIAN_GOOGLE_GMAIL_OWNER_EMAIL:email,VIVIAN_GOOGLE_GMAIL_CLIENT_ID:"gmail-test-fixture.apps.googleusercontent.com",
  VIVIAN_GOOGLE_GMAIL_CLIENT_SECRET:"gmail-testing-fixture-secret",VIVIAN_GOOGLE_GMAIL_VAULT_KEY:randomBytes(32).toString("base64"),
  VIVIAN_GOOGLE_GMAIL_PERSONAL_CLIENT_ID:"gmail-personal-fixture.apps.googleusercontent.com",
  VIVIAN_GOOGLE_GMAIL_PERSONAL_CLIENT_SECRET:"gmail-personal-fixture-secret"};
const cfg=gmailSendConfig(config("gmail",env),env);
const lease={ownerId:owner,product:"gmail",providerSubjectHash:opaque(),flow:opaque(),version:opaque(),
  accessToken:"fixture-gmail-send-access",grantedScopes:[GMAIL_SEND_SCOPE],expiresAt:Date.now()+300_000};
const actor={id:owner,session:opaque()};
const prompt=(suggested=["ALLOW_ONCE","ALLOW_AUDIENCE_ALWAYS","ALLOW_TOOL_ALWAYS","DENY_ONCE"])=>({
  resultType:"input_required",requestState:state,inputRequests:{approval_choice:{method:"elicitation/create",params:{
    mode:"form",message:"From Google: review the recipient. <svg onload='alert(1)'>",
    requestedSchema:{type:"object",required:["approval_choice"],properties:{approval_choice:{
      type:"string",title:"Let Vivian send?",enum:suggested,enumNames:suggested.map(x=>x==="ALLOW_ONCE"?"Allow once":x==="DENY_ONCE"?"Don't allow":"Always allow"),
    }}},
  }}},
});
const done={resultType:"complete",structuredContent:{id:"google-fixture-sent-1",threadId:"thread-fixture-1"},content:[]};
const rpc=(id,result=done)=>({jsonrpc:"2.0",id,result});
const muted={resultType:"complete",isError:true,content:[{type:"text",text:"Action canceled. The user declined the confirmation request."}]};
const recordMatches=(x,y)=>x!=null && Object.entries(y).every(([k,v])=>x[k]===v);
function memoryLedger(){
  const rows=new Map();
  return {rows,get:async id=>rows.has(id)?{...rows.get(id)}:null,
    add:async row=>{if(rows.has(row.owner_id))return false;rows.set(row.owner_id,{...row});return true;},
    replace:async(before,after,liveAt)=>{const cur=rows.get(before.owner_id);
      if(!recordMatches(cur,before)||(liveAt!==undefined && cur.deadline<=liveAt))return false;
      rows.set(after.owner_id,{...after});return true;},
    remove:async row=>recordMatches(rows.get(row.owner_id),row) && rows.delete(row.owner_id),
  };
}
function brokerStore(){
  let row=null;
  return {putInitial:async r=>{row={...r};},find:async f=>recordMatches(row,f)?{...row}:null,
    swap:async(a,b)=>{if(!recordMatches(row,a))return false;row={...b};return true;},
    remove:async f=>{if(recordMatches(row,f))row=null;},
  };
}
const parseCall=(url,init)=>{
  assert.equal(url,main);assert.equal(init.method,"POST");assert.equal(init.redirect,"error");assert.equal(init.cache,"no-store");
  const h=new Headers(init.headers),p=JSON.parse(init.body);
  assert.equal(h.get("authorization"),"Bearer "+lease.accessToken);
  assert.equal(h.get("mcp-protocol-version"),"2026-07-28");
  assert.equal(h.get("accept"),"application/json, text/event-stream");
  assert.equal(p.method,"tools/call");assert.equal(p.params.name,"send_message");
  assert.deepEqual(p.params.arguments,arg);
  assert.equal(p.params._meta["io.modelcontextprotocol/protocolVersion"],"2026-07-28");
  assert.deepEqual(p.params._meta["io.modelcontextprotocol/clientCapabilities"],{elicitation:{form:{}}});
  return p;
};
test("send consent is separate, strict and disabled by default",()=>{
  assert.ok(cfg);assert.deepEqual(grantScopes(cfg),[GMAIL_SEND_SCOPE]);
  assert.equal(gmailSendConfig(config("gmail",env),{...env,VIVIAN_GOOGLE_GMAIL_SEND_ENABLED:"0"}),null);
  assert.equal(gmailSendConfig(config("gmail",env),{...env,VIVIAN_GOOGLE_WORKSPACE_WRITES_ENABLED:"0"}),null);
});

test("review and provider proof are exact, private, mode/owner/account/session-bound and one-use",async()=>{
  const db=memoryLedger(),now=Date.now(),review=await stageSend(cfg,actor,lease,db,only,now);
  assert.deepEqual(review.display,{from:email,...only});
  assert.doesNotMatch(review.receipt,/recipient|Fixture|opaque/);
  assert.doesNotMatch(JSON.stringify(await db.get(owner)),/recipient|Fixture|opaque/);
  assert.equal(await stageSend(cfg,actor,lease,db,only,now),null);
  const claim=(c,a,l,id=review.id,r=review.receipt,t=now)=>claimSend(c,a,l,db,id,r,"review",t);
  assert.equal(await claim(cfg,actor,{...lease,grantedScopes:["https://www.googleapis.com/auth/gmail.drafts"]}),null);
  assert.equal(await claim(cfg,actor,{...lease,providerSubjectHash:opaque()}),null);
  assert.equal(await claim({...cfg,mode:"personal"},actor,lease),null);
  assert.equal(await claim(cfg,{...actor,session:opaque()},lease),null);
  assert.equal(await claim(cfg,actor,{...lease,flow:opaque()}),null);
  assert.equal(await claim(cfg,actor,lease,review.id,review.receipt+".tamper"),null);
  assert.equal(await claim(cfg,actor,lease,review.id,review.receipt,review.expiresAt),null);
  const conflated=await Promise.all([claim(cfg,actor,lease),claim(cfg,actor,lease)]);
  assert.equal(conflated.filter(Boolean).length,1);
  const first=conflated.find(Boolean);
  const next=await pauseSend(cfg,actor,lease,db,first.row,first.value.message,state,now);
  assert.ok(next);assert.deepEqual(next.display,review.display);assert.equal(await claim(cfg,actor,lease),null);
  assert.doesNotMatch(next.receipt,/recipient|Fixture|opaque/);
  assert.doesNotMatch(JSON.stringify(await db.get(owner)),/recipient|Fixture|opaque/);
  const second=await claimSend(cfg,actor,lease,db,next.id,next.receipt,"google",now);
  assert.equal(second.value.requestState,state);assert.deepEqual(second.value.message,only);
  assert.equal(await claimSend(cfg,actor,lease,db,next.id,next.receipt,"google",now),null);
  assert.equal(sendPublicState(await db.get(owner),now).stage,"busy");
  assert.equal(sendPublicState(await db.get(owner),now+76_000).stage,"uncertain");
  assert.equal(await stageSend(cfg,actor,lease,db,only,now+76_000),null);
});
test("one approved JSON-RPC POST, bounded SSE; provider persistent approvals are not accepted",async()=>{
  const original=[];
  const q=await callGmailSend(lease,only,undefined,async (url,init)=>{
    const p=parseCall(url,init);original.push(p);
    const data=': hello\r\n\r\ndata:\r\n\r\ndata: '+JSON.stringify(rpc(p.id,prompt()))+'\r\n\r\n';
    const b=new TextEncoder().encode(data);
    return new Response(new ReadableStream({start(c){for(let j=0;j<b.length;j+=7)c.enqueue(b.slice(j,j+7));c.close();}}),
      {headers:{"content-type":"text/event-stream; charset=utf-8"}});
  });
  assert.equal(q.stage,"google");assert.equal(q.requestState,state);assert.equal(q.allowLabel,"Allow once");assert.equal(q.denyLabel,"Don't allow");
  assert.equal(original[0].params.inputResponses,undefined);
  const yes=await callGmailSend(lease,only,{requestState:q.requestState,choice:"allow-once"},async(url,init)=>{
    const p=parseCall(url,init);original.push(p);
    assert.deepEqual(p.params.arguments,original[0].params.arguments);
    assert.equal(p.params.requestState,state);assert.deepEqual(p.params.inputResponses,{approval_choice:{action:"accept",content:{approval_choice:"ALLOW_ONCE"}}});
    return Response.json(rpc(p.id));
  });
  assert.deepEqual(yes,{stage:"sent",messageId:"google-fixture-sent-1"});
  assert.equal(original.length,2);assert.notEqual(original[0].id,original[1].id);
  assert.deepEqual(await callGmailSend(lease,only,{requestState:state,choice:"allow-always"},()=>assert.fail("never dispatch")), {stage:"blocked"});
});
test("no fallback or silent retry on denial, malformed form/receipt, a later form, oversized response, or a lost send",async()=>{
  const send=async (reply,choice)=>{let calls=0;
    const worth=await callGmailSend(lease,only,choice?{requestState:state,choice}:undefined,async(url,init)=>{
      const p=parseCall(url,init);calls++;return reply(p);
    });
    assert.equal(calls,1);return worth.stage;
  };
  assert.equal(await send(p=>Response.json(rpc(p.id,muted)),"deny-once"),"denied");
  assert.equal(await send(p=>Response.json(rpc(p.id)),"deny-once"),"uncertain");
  assert.equal(await send(p=>Response.json(rpc(p.id,prompt(["ALLOW_TOOL_ALWAYS","DENY_ONCE"])))),"blocked");
  assert.equal(await send(p=>Response.json(rpc(p.id,prompt())),"allow-once"),"blocked");
  assert.equal(await send(p=>Response.json(rpc(p.id,{...done,structuredContent:{id:"not-enough"}}))),"uncertain");
  assert.equal(await send(()=>Response.json(rpc("wrong-id"))),"uncertain");
  assert.equal(await send(()=>new Response(" ".repeat(70_000),{headers:{"content-type":"application/json"}})),"uncertain");
  assert.equal(await send(()=>{throw Error("lost after request");}),"uncertain");
});

test("actual Vivian send route: Google consent, exact preview, optional Google form, durable lost-send recovery", async()=>{
  const compiled=await build({entryPoints:["app/api/google/workspace/[product]/[action]/route.ts"],bundle:true,write:false,platform:"node",format:"cjs",packages:"external",
    plugins:[{name:"only-fixtures",setup(p){
      p.onResolve({filter:/^server-only$/},()=>({path:"marker",namespace:"fixture"}));
      p.onResolve({filter:/^(?:@\/lib\/google-workspace-prod\/store|\.\/store)$/},()=>({path:"vault",namespace:"fixture"}));
      p.onResolve({filter:/^\.\/gmail-send-store$/},()=>({path:"send",namespace:"fixture"}));
      p.onLoad({filter:/.*/,namespace:"fixture"},({path})=>({contents:path==="vault"
        ?"export const workspaceStore=(p,m,g='read')=>globalThis.__sendFixture.vaults[p][m][g]"
        :path==="send"?"export const gmailSendStore=()=>globalThis.__sendFixture.db":"export {}"}));
    }}]});
  const require=createRequire(import.meta.url);
  const newWorker=()=>{const m={exports:{}};new Function("require","module","exports",compiled.outputFiles[0].text)(require,m,m.exports);return m.exports;};
  let route=newWorker();
  const groups=()=>({read:brokerStore(),write:brokerStore(),send:brokerStore()});
  const db=memoryLedger(),f={db,vaults:{gmail:{testing:groups(),personal:groups()}}};
  const before=Object.fromEntries(Object.keys(env).map(k=>[k,process.env[k]]));before.VIVIAN_GOOGLE_GMAIL_PERSONAL_MODE=process.env.VIVIAN_GOOGLE_GMAIL_PERSONAL_MODE;
  const original=globalThis.fetch;
  const ctx=(action,product="gmail")=>({params:Promise.resolve({product,action})});
  const HOST=new URL(ORIGIN).host, pathname=(action,product="gmail")=>ORIGIN+"/api/google/workspace/"+product+"/"+action;
  const post=(action,body,opts={})=>route.POST(new Request(pathname(action,opts.product),{
    method:"POST",headers:{host:HOST,origin:opts.origin??ORIGIN,"sec-fetch-site":opts.site??"same-origin",authorization:"Bearer "+(opts.token??"fixture-owner-token"),
      ...(opts.cookie?{cookie:opts.cookie}:{}),...(body===undefined?{}:{"content-type":"application/json"})},
    ...(body===undefined?{}:{body:JSON.stringify(body)}),
  }),ctx(action,opts.product));
  const json=async(p,status=200)=>{const r=await p,b=await r.json();assert.equal(r.status,status,JSON.stringify(b));assert.equal(r.headers.get("cache-control"),"private, no-store, max-age=0");return b;};
  const envProof=({id,receipt})=>({id,receipt});
  const start=async()=>{
    const response=await post("send-start");
    assert.equal(response.status,200);
    const cb=response.headers.get("set-cookie");assert.match(cb,/__Host-vivian-google-gmail-send=/);
    assert.match(cb,/HttpOnly/i);assert.match(cb,/Secure/i);assert.match(cb,/SameSite=lax/i);
    const consent=new URL((await response.json()).url);
    assert.equal(consent.searchParams.get("scope"),"openid email "+GMAIL_SEND_SCOPE);
    assert.equal(consent.searchParams.get("include_granted_scopes"),"false");
    assert.equal(consent.searchParams.get("code_challenge_method"),"S256");
    assert.equal(consent.searchParams.get("redirect_uri"),pathname("callback"));
    return {cookie:cb.split(";")[0],state:consent.searchParams.get("state")};
  };
  const cb=(tx,value=tx.state)=>route.GET(new Request(pathname("callback")+"?"+new URLSearchParams({state:value,code:"send-fixture"}),
    {headers:{host:HOST,cookie:tx.cookie,"sec-fetch-mode":"navigate"}}),ctx("callback"));
  async function connect(expected=200){
    const tx=await start();
    assert.ok((await cb(tx,"not-the-same-state")).headers.get("location").endsWith("oauth=cancelled"));
    assert.ok((await cb(tx)).headers.get("location").endsWith("oauth=send-finish"));
    return json(post("send-finish",undefined,{cookie:tx.cookie}),expected);
  }
  const calls=[];
  let googleAccount=email,googleScope=GMAIL_SEND_SCOPE, behavior="challenge";
  try{
    Object.assign(process.env,env);delete process.env.VIVIAN_GOOGLE_GMAIL_PERSONAL_MODE;globalThis.__sendFixture=f;
    globalThis.fetch=async(input,init)=>{
      const href=String(input);
      if(href.startsWith(env.VIVIANAUTH_URL)){
        const approved=init.headers.Authorization==="Bearer fixture-owner-token";
        return Response.json({user:{id:approved?owner:"visitor",email:approved?email:"guest@example.invalid",
          email_confirmed_at:"2026-12-20T00:00:00Z",is_anonymous:false}});
      }
      if(href==="https://oauth2.googleapis.com/token"){
        assert.equal(init.body.get("code"),"send-fixture");
        return Response.json({token_type:"Bearer",access_token:lease.accessToken,refresh_token:"fixture-refresh-credentials",
          expires_in:3600,scope:"openid email "+googleScope});
      }
      if(href==="https://openidconnect.googleapis.com/v1/userinfo")return Response.json({email:googleAccount,email_verified:true,sub:"fixture-google-subject"});
      const p=parseCall(href,init);calls.push(p);
      if(behavior==="lost")throw Error("fixture transport interruption");
      if(!p.params.requestState && behavior==="challenge")return Response.json(rpc(p.id,prompt()));
      const choice=p.params.inputResponses?.approval_choice?.content?.approval_choice;
      return Response.json(rpc(p.id,choice==="DENY_ONCE"?muted:done));
    };
    process.env.VIVIAN_GOOGLE_GMAIL_SEND_ENABLED="0";
    await json(post("send-status"),404);
    process.env.VIVIAN_GOOGLE_GMAIL_SEND_ENABLED="1";
    await json(post("send-status",undefined,{product:"calendar"}),404);
    await json(post("send-start",undefined,{token:"visitor"}),404);
    await json(post("send-review",only,{origin:"https://other.example.invalid"}),403);
    await json(post("send-review",only,{site:"cross-site"}),403);
    await json(post("send-confirm",{id:opaque(),receipt:"bad-bad-receipt-in-fixture"}),409);
    assert.equal(calls.length,0);
    googleAccount="other@example.invalid";
    assert.equal((await connect(409)).code,"account");
    googleAccount=email;googleScope=GMAIL_SEND_SCOPE+" https://www.googleapis.com/auth/gmail.drafts";
    assert.equal((await connect(409)).code,"scope");
    googleScope=GMAIL_SEND_SCOPE;
    await connect();
    assert.deepEqual(await json(post("send-status")),{connected:true,previous:null});
    assert.deepEqual(await json(post("status")),{connected:false}); // no Gmail read reuse

    await json(post("send-review",{...only,bcc:["extra@example.invalid"]}),400);
    await json(post("send-review",{...only,subject:"unsafe\u202E"}),400);
    const beforeSend=await json(post("send-review",only));
    assert.deepEqual(beforeSend.display,{from:email,...only});
    assert.equal(calls.length,0);
    await json(post("send-confirm",{...envProof(beforeSend),body:"wrong"}),400);
    await json(post("send-decision",{...envProof(beforeSend),decision:"allow-once"}),409);
    assert.equal(calls.length,0);
    const both=await Promise.all([post("send-confirm",envProof(beforeSend)),post("send-confirm",envProof(beforeSend))]);
    assert.deepEqual(both.map(response=>response.status).sort(),[200,409]);
    const form=await both.find(r=>r.ok).json();assert.equal(form.stage,"google");
    assert.equal(form.requestState,undefined);assert.doesNotMatch(JSON.stringify(form),/raw-opaque-state|Always allow/);
    assert.equal(calls.length,1);

    route=newWorker(); // New server instance, same durable digest ledger.
    assert.equal((await json(post("send-status"))).previous.stage,"google");
    await json(post("send-decision",{...envProof(form),decision:"allow-always"}),400);
    await json(post("send-confirm",envProof(beforeSend)),409);
    assert.equal(calls.length,1);
    const d=await json(post("send-decision",{...envProof(form),decision:"deny-once"}));
    assert.equal(d.stage,"denied");assert.equal(calls.length,2);
    assert.equal(calls[1].params.inputResponses.approval_choice.content.approval_choice,"DENY_ONCE");
    await json(post("send-decision",{...envProof(form),decision:"allow-once"}),409);
    await json(post("send-clear",{id:d.id,action:"new-email"}));
    const next=await json(post("send-review",only));
    const asked=await json(post("send-confirm",envProof(next)));
    const success=await Promise.all([post("send-decision",{...envProof(asked),decision:"allow-once"}),post("send-decision",{...envProof(asked),decision:"allow-once"})]);
    assert.deepEqual(success.map(r=>r.status).sort(),[200,409]);
    const sent=await success.find(r=>r.ok).json();assert.equal(sent.stage,"sent");
    assert.equal(calls.length,4);assert.deepEqual(calls[2].params.arguments,calls[3].params.arguments);
    assert.equal((await json(post("send-status"))).previous.stage,"sent");
    await json(post("send-clear",{id:sent.id,action:"new-email"}));
    behavior="direct";
    const direct=await json(post("send-review",only));
    assert.equal(calls.length,4);
    const sentDirect=await json(post("send-confirm",envProof(direct)));
    assert.equal(sentDirect.stage,"sent");assert.equal(calls.length,5);
    await json(post("send-clear",{id:sentDirect.id,action:"new-email"}));

    behavior="lost";
    const lostReview=await json(post("send-review",only));
    const lost=await json(post("send-confirm",envProof(lostReview)));
    assert.equal(lost.stage,"uncertain");assert.equal(calls.length,6);
    await json(post("send-confirm",envProof(lostReview)),409);
    await json(post("send-review",only),409);
    await json(post("send-clear",{id:lost.id,action:"new-email"}),409);
    await json(post("send-disconnect"));
    assert.equal((await json(post("send-status"))).previous.stage,"uncertain");
    await connect();
    await json(post("send-review",only),409);
    await json(post("send-clear",{id:lost.id,action:"checked-sent"}));
    assert.equal(calls.length,6);
    const abandoned=await json(post("send-review",only));
    await json(post("send-clear",{id:abandoned.id,action:"discard"}));
    await json(post("send-confirm",envProof(abandoned)),409);
    assert.equal(calls.length,6);
  }finally{
    globalThis.fetch=original;delete globalThis.__sendFixture;
    for(const[k,v]of Object.entries(before))if(v===undefined)delete process.env[k];else process.env[k]=v;
  }
});
