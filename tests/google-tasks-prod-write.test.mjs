import assert from "node:assert/strict";
import {randomBytes} from "node:crypto";
import {test} from "node:test";
import {CALLBACK,hash,SCOPE} from "../lib/google-tasks/policy.ts";
import {isExactWriteGrant,writeOAuth,writeMode,WRITE_SCOPE,WRITE_SCOPES,taskWriteJournalOwner,writeCookie} from "../lib/google-tasks/write-auth.ts";
import {writeWorkflow} from "../lib/google-tasks/write-workflow.ts";
const config={email:"owner@example.test",clientId:"fixture-client.apps.googleusercontent.com",secret:"synthetic-only-secret",key:randomBytes(32)};
const actor={id:"fixture-owner",session:hash("active-session")};
const grant={ownerId:actor.id,txn:"fixture-grant",accessToken:"fake-write-access-token",expiresAt:Date.now()+3600000,grantedScopes:[WRITE_SCOPE]};
const read={...grant,grantedScopes:[SCOPE],accessToken:"fake-read-access-token"};
const check=async()=>true;
const time={scheduledDate:new Date(Date.now()+2*86400000).toISOString().slice(0,10),scheduledTime:"19:30:00",timeZone:"Asia/Bangkok"};
const wire=(body,status)=>Response.json(body,{status});

function vault(){
 const rows=new Map, match=(r,f)=>Object.keys(f).every(k=>r[k]===f[k]);
 return {rows,put:async r=>rows.set(r.owner_id,r),find:async f=>[...rows.values()].find(r=>match(r,f))??null,advance:async(a,b)=>{
   if(rows.get(a.owner_id)?.txn!==a.txn||rows.get(a.owner_id)?.phase!==a.phase)return false;
   rows.set(b.owner_id,b);return true;
 },remove:async f=>{for(const [k,v] of rows)if(match(v,f))rows.delete(k);}};
}
function journal(){
 const rows=new Map;
 return {rows,find:async k=>rows.get(k)||null,insert:async r=>{if(rows.has(r.owner_id))return false;rows.set(r.owner_id,r);return true;},
   cas:async(a,b)=>{if(rows.get(a.owner_id)?.box!==a.box)return false;rows.set(a.owner_id,b);return true;}};
}
function oauth(scope=WRITE_SCOPES.join(" "),writeSubject="google-test-owner") {
 return async (input,init)=>{
  if(input==="https://oauth2.googleapis.com/token"){
   assert.equal(init.body.get("redirect_uri"),CALLBACK);
   assert.equal(init.redirect,"error");assert.equal(init.body.get("code"),"mock-auth-code");
   return wire({expires_in:3600,scope,token_type:"Bearer",access_token:grant.accessToken,refresh_token:"fake-write-refresh-token"});
  }
  assert.equal(input,"https://openidconnect.googleapis.com/v1/userinfo");
  const auth=init.headers.Authorization;
  assert.ok([read.accessToken,grant.accessToken].some(x=>auth==="Bearer "+x));
  return wire({sub:auth.endsWith(grant.accessToken)?writeSubject:"google-test-owner",email:config.email,email_verified:true});
 };
}
function provider(){
 const tasks=new Map([["seed",{id:"seed",taskListId:"default-a",title:"Test task",deadlineDate:time.scheduledDate,lastModified:"2026-12-20T07:00:00Z"}]]);
 const writes=[];
 const remote=async (input,o)=>{
  assert.equal(String(input),"https://tasksmcp.googleapis.com/mcp/v1self");
  assert.equal(o.redirect,"error");
  assert.equal(new Headers(o.headers).get("Authorization"),"Bearer "+grant.accessToken);
  const v=JSON.parse(o.body);
  const reply=result=>wire({jsonrpc:"2.0",id:v.id,result});
  const structured=structuredContent=>reply({content:[],structuredContent});
  if(v.method==="initialize")return reply({protocolVersion:v.params.protocolVersion,capabilities:{tools:{}},serverInfo:{name:"mock",version:"1"}});
  if(v.method==="notifications/initialized")return new Response(null,{status:202});
  assert.equal(v.method,"tools/call");const {name,arguments:args}=v.params;
  if(name==="list_tasks"){
   assert.deepEqual(args,{pageSize:5,filter:{taskListId:"~default",state:"UNCOMPLETED",includeDeleted:false}});
   return structured({tasks:[...tasks.values()].filter(r=>r.taskListId==="default-a")});
  }
  if(name==="get_task")return structured(tasks.get(args.taskId));
  assert.ok(name==="update_task"||name==="create_task"); writes.push({name,args});
  if(name==="update_task"){
   assert.deepEqual(Object.keys(args).sort(),["scheduledDate","scheduledTime","taskId","timeZone"]);
   const {taskId,...updates}=args;
   const result={...tasks.get(taskId),...updates,lastModified:"2026-12-20T07:01:00Z"};
   tasks.set(taskId,result);return structured(result);
  }
  assert.deepEqual(Object.keys(args).sort(),["scheduledDate","scheduledTime","timeZone","title"]);
  const record={...args,id:"new-"+writes.length,taskListId:"default-a",lastModified:"2026-12-20T07:02:00Z"};
  tasks.set(record.id,record);
  if(args.title==="Uncertain")throw new Error("synthetic lost acknowledgement");
  return structured(record);
 };
 return {remote,tasks,writes};
}
async function consent(b, source=read) {
 const s=await b.start(actor,source);
 const location=new URL(s.url);
 assert.equal(location.searchParams.get("scope"),WRITE_SCOPES.join(" "));
 assert.equal(location.searchParams.get("access_type"),"offline");assert.equal(location.searchParams.get("code_challenge_method"),"S256");
 const q=new URLSearchParams({state:location.searchParams.get("state"),code:"mock-auth-code"});
 assert.equal(await b.returned(q,"a".repeat(43)),null);
 assert.equal(await b.returned(q,s.binder),true);
 return s;
}
test("write OAuth separate and exact; requires same authenticated read owner, browser, session and Google subject",async()=>{
 assert.equal(isExactWriteGrant("openid email "+SCOPE),false);
 assert.equal(read.grantedScopes.length,1);assert.equal(writeCookie(new Request(CALLBACK)),"");
 const db=vault();
 const b=writeOAuth(config,db,oauth());
 await assert.rejects(b.start(actor,null),/connect-read-first/);
 const s=await consent(b);
 await assert.rejects(b.finish({...actor,session:hash("other")},s.binder),/expired/);
 const finishes=await Promise.allSettled([b.finish(actor,s.binder),b.finish(actor,s.binder)]);
 assert.equal(finishes.filter(x=>x.status==="fulfilled").length,1);
 assert.deepEqual((await b.lease(actor)).grantedScopes,[WRITE_SCOPE]);
 assert.ok(await b.lease({...actor,session:"different"})); assert.equal(await b.lease({...actor,id:"another-owner"}),null);
 assert.ok(!JSON.stringify([...db.rows.values()]).includes(grant.accessToken));
 assert.ok(!db.rows.has(actor.id));
 await b.disconnect(actor);assert.equal(await b.lease(actor),null);
 for(const [scope,sub] of [["openid email "+SCOPE,"google-test-owner"],[WRITE_SCOPES.join(" "),"other-sub"]]){
   const wrong=writeOAuth(config,vault(),oauth(scope,sub));const s=await consent(wrong);
   await assert.rejects(wrong.finish(actor,s.binder));assert.equal(await wrong.lease(actor),null);
 }
});
test("journal binds two independent workers to one exact confirm and preserves deadline after Google readback",async()=>{
 const db=journal(),p=provider();
 const first=writeWorkflow(config,db,Date.now,p.remote), second=writeWorkflow(config,db,Date.now,p.remote);
 assert.equal((await first.prepare(actor,read,{operation:"create",title:"Blocked",...time},check)).code,"stale");
 const prepared=await first.prepare(actor,grant,{operation:"reschedule",taskId:"seed",...time},check);
 assert.equal(prepared.ok,true);assert.equal(p.writes.length,0);
 const confirmation=prepared.data.confirmation;
 const raw=JSON.stringify([...db.rows.values()]);
 assert.ok(!raw.includes("Test task")&&!raw.includes(confirmation)&&!raw.includes(grant.accessToken));assert.ok(db.rows.has(taskWriteJournalOwner(actor.id)));
 assert.equal((await second.commit({...actor,session:"different-session"},grant,{confirmation},check)).code,"stale");
 assert.equal((await second.commit(actor,{...grant,txn:"different-lease"},{confirmation},check)).code,"stale");
 assert.equal((await second.commit(actor,grant,{confirmation},async()=>false)).code,"stale");
 const outcomes=await Promise.all([first.commit(actor,grant,{confirmation},check),second.commit(actor,grant,{confirmation},check)]);
 assert.equal(outcomes.filter(res=>res.ok).length,1);assert.equal(p.writes.length,1);
 assert.equal(outcomes.find(res=>res.ok).data.deadlineDate,time.scheduledDate);
 assert.equal(p.tasks.get("seed").scheduledTime,time.scheduledTime);
 assert.equal((await second.commit(actor,grant,{confirmation},check)).code,"stale");
 const newTask=await first.prepare(actor,grant,{operation:"create",title:"One task",...time},check);
 assert.ok((await second.commit(actor,grant,{confirmation:newTask.data.confirmation},check)).ok);
 assert.equal([...p.tasks.values()].filter(x=>x.title==="One task").length,1);
});
test("stale state, unsupported recurring/deleted/assigned, bad local time and ambiguous writes fail closed",async()=>{
 const db=journal(),p=provider(),w=writeWorkflow(config,db,Date.now,p.remote);
 p.tasks.set("repeat",{id:"repeat",taskListId:"default-a",title:"Repeat",recurrenceRule:{dailySchedule:{}},lastModified:"2026-12-20T07:00:00Z"});
 assert.equal((await w.prepare(actor,grant,{operation:"reschedule",taskId:"repeat",...time},check)).ok,false);
 assert.equal((await w.prepare(actor,grant,{operation:"create",title:"DST",scheduledDate:"2027-03-14",scheduledTime:"02:30:00",timeZone:"America/New_York"},check)).code,"invalid");
 const preview=await w.prepare(actor,grant,{operation:"reschedule",taskId:"seed",...time},check);
 p.tasks.get("seed").lastModified="2026-12-20T07:02:00Z";
 assert.equal((await w.commit(actor,grant,{confirmation:preview.data.confirmation},check)).code,"stale");assert.equal(p.writes.length,0);
 const created=await w.prepare(actor,grant,{operation:"create",title:"Uncertain",...time},check);
 assert.equal((await w.commit(actor,grant,{confirmation:created.data.confirmation},check)).code,"unknown");
 assert.equal(p.writes.length,1);
 const anotherWorker=writeWorkflow(config,db,Date.now,p.remote);
 const secondActor={...actor,session:"fresh-vivian-token"};
 assert.equal((await anotherWorker.prepare(secondActor,{...grant,txn:"fresh-write-grant"},{operation:"create",title:"Too soon",...time},check)).code,"unknown");
 assert.equal(p.writes.length,1);
});

// Production Next handler: no mock-mode switch in app, only bundle replacements in this test.
test("production write HTTP route is separately flagged, owner/session/Origin gated, and lacks deletes",async()=>{
 const {build}=await import("esbuild");
 const {createRequire}=await import("node:module");
 const fakeStore=`export const taskStore=()=>globalThis.__tasksWriteStore`;
 const fakeJournal=`export const writeJournal=()=>globalThis.__tasksWriteJournal`;
 const entries={"store":fakeStore,"write-store":fakeJournal,"server-only":"export {}"};
 const compiled=await build({entryPoints:["app/api/google/tasks/write/[action]/route.ts"],bundle:true,write:false,platform:"node",format:"cjs",packages:"external",
   plugins:[{name:"fixtures",setup(b){
     b.onResolve({filter:/^server-only$/},()=>({path:"server-only",namespace:"fixture"}));
     b.onResolve({filter:/^@\/lib\/google-tasks\/(?:write-)?store$/},args=>({path:args.path.split("/").at(-1),namespace:"fixture"}));
     b.onLoad({filter:/.*/,namespace:"fixture"},args=>({contents:entries[args.path]}));
   }}]});
 const mod={exports:{}};
 new Function("require","module","exports",compiled.outputFiles[0].text)(createRequire(import.meta.url),mod,mod.exports);
 const core="https://vivianlabs.vercel.app";
 const env={NODE_ENV:"production",VERCEL_ENV:"production",VIVIAN_TASKS_PROD_ENABLED:"1",VIVIAN_TASKS_PROD_WRITE_ENABLED:"0",
   VIVIAN_TASKS_OWNER_EMAIL:config.email,VIVIAN_TASKS_OAUTH_CLIENT_ID:config.clientId,VIVIAN_TASKS_OAUTH_CLIENT_SECRET:config.secret,VIVIAN_TASKS_VAULT_KEY:config.key.toString("base64"),
   VIVIANAUTH_URL:"https://vv-auth.example.test",VIVIAN_INTERNAL_TOKEN:"fake",DEV_BYPASS_LOGIN:"false",NEXT_PUBLIC_DEV_BYPASS_LOGIN:"false"};
 const before=Object.fromEntries(Object.keys(env).map(k=>[k,process.env[k]])),native=globalThis.fetch;
 let checked=0;const db=vault();
 globalThis.__tasksWriteStore=db;globalThis.__tasksWriteJournal=journal();
 const request=(action,token="owner",origin=core,body)=>mod.exports.POST(new Request(core+"/api/google/tasks/write/"+action,{
   method:"POST",headers:{host:new URL(core).host,origin,authorization:"Bearer "+token,...(body?{"content-type":"application/json"}:{})},...(body?{body:JSON.stringify(body)}:{})
 }),{params:Promise.resolve({action})});
 try {
   Object.assign(process.env,env);
   globalThis.fetch=async(url,opts)=>{
     checked++;assert.equal(url,"https://vv-auth.example.test/api/verify");
     const who=opts.headers.Authorization==="Bearer owner";
     return wire({user:{id:who?actor.id:"other",email:who?config.email:"other@example.test",email_confirmed_at:"ok",is_anonymous:false}});
   };
   assert.equal((await request("status")).status,404);assert.equal(checked,0);
   process.env.VIVIAN_TASKS_PROD_WRITE_ENABLED="1";
   assert.equal((await request("commit","owner","https://cross.example.test",{})).status,403);assert.equal(checked,0);
   assert.equal((await request("status","not-owner")).status,404);
   assert.equal((await request("delete")).status,404);
   assert.deepEqual(await (await request("status")).json(),{connected:false});
   assert.deepEqual(await (await request("commit","owner",core,{confirmation:"fake"})).json(),{ok:false,code:"read-only"});
   assert.deepEqual(await (await request("start")).json(),{code:"connect-read-first"});
   assert.equal(db.rows.size,0);
 } finally{
   globalThis.fetch=native;delete globalThis.__tasksWriteStore;delete globalThis.__tasksWriteJournal;
   for(const[k,v] of Object.entries(before)){if(v===undefined)delete process.env[k];else process.env[k]=v;}
 }
});

test("write grant renews only on demand, with one CAS claim; no wider or longer grant",async()=>{
 let now=Date.now(), refreshes=0, bad=false, revoked=false;
 const db=vault();
 const p=async(input,init)=>{
  if(input!=="https://oauth2.googleapis.com/token"||init.body.get("grant_type")!=="refresh_token")return oauth()(input,init);
  refreshes++;
  assert.equal(init.body.get("refresh_token"),"fake-write-refresh-token");
  assert.equal(init.body.has("scope"),false);
  if(revoked)return wire({error:"invalid_grant"},400);
  return wire({token_type:"Bearer",access_token:"new-fake-write-token",expires_in:3600,...(bad?{scope:"openid email "+SCOPE}:{})});
 };
 const first=writeOAuth(config,db,p,()=>now), second=writeOAuth(config,db,p,()=>now);
 const s=await consent(first);
 await first.finish(actor,s.binder);
 const original=await first.lease(actor), deadline=Date.parse([...db.rows.values()][0].expires_at);
 assert.equal(deadline,now+7*86400_000);
 now+=3600_001;
 assert.equal(await first.status(actor),true);assert.equal(refreshes,0);
 const outcomes=await Promise.allSettled([first.lease(actor),second.lease(actor)]);
 assert.ok(outcomes.some(x=>x.status==="fulfilled"&&x.value?.accessToken==="new-fake-write-token"));assert.equal(refreshes,1);
 assert.equal(await first.current(actor,original.txn),false);
 assert.equal(Date.parse([...db.rows.values()][0].expires_at),deadline);
 now+=3600_001;bad=true;await assert.rejects(first.lease(actor),/reconnect/);assert.equal(await second.status(actor),false);
 bad=false;const reopened=await consent(first,{...read,expiresAt:now+3600000});await first.finish(actor,reopened.binder);
 now+=3600_001;revoked=true;await assert.rejects(first.lease(actor),/reconnect/);assert.equal(await first.status(actor),false);
});

test("Personal selects explicit separate OAuth credentials and a 90-day ceiling, never reuses Testing",async()=>{
 const personal={...config,clientId:"personal-demo.apps.googleusercontent.com",secret:"personal-synthetic-secret"};
 const env={VIVIAN_TASKS_OAUTH_PERSONAL_MODE:"1",VIVIAN_TASKS_PERSONAL_CLIENT_ID:personal.clientId,VIVIAN_TASKS_PERSONAL_CLIENT_SECRET:personal.secret};
 assert.equal(writeMode(config,env),null);
 assert.equal(writeMode(personal,env),"personal");
 assert.equal(writeMode(config,{}),"testing");
 const db=vault(), now=Date.now(), original=writeOAuth(config,db,oauth(),()=>now,"testing");
 const old=await consent(original);await original.finish(actor,old.binder);assert.ok(await original.status(actor));
 const personalBroker=writeOAuth(personal,db,oauth(),()=>now,"personal");
 assert.equal(await personalBroker.status(actor),false);
 assert.equal(await original.status(actor),false); // cannot revive the old cached grant after checking the new mode
 const connected=await consent(personalBroker);await personalBroker.finish(actor,connected.binder);
 assert.equal(Date.parse([...db.rows.values()][0].expires_at),now+90*86400_000);
 const capDb=vault();
 const cap=writeOAuth(personal,capDb,async (url,opts)=>{
   const r=await oauth()(url,opts);
   return url==="https://oauth2.googleapis.com/token"?wire({...await r.json(),refresh_token_expires_in:86400}):r;
 },()=>now,"personal");
 const shorter=await consent(cap);await cap.finish(actor,shorter.binder);assert.ok(await cap.lease(actor));assert.equal(Date.parse([...capDb.rows.values()][0].expires_at),now+86400_000);
});
