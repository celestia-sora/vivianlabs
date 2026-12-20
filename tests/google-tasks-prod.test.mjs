import {test} from "node:test";import assert from "node:assert/strict";import {randomBytes} from "node:crypto";
import {broker} from "../lib/google-tasks/broker.ts";
import {config,owner,ORIGIN,CALLBACK,SCOPES,SCOPE,safeRequest,hash,cookie,COOKIE} from "../lib/google-tasks/policy.ts";
import {readAuthorizedDefaultTasks,GOOGLE_TASKS_SELF_ENDPOINT} from "../lib/google-tasks/read.ts";
const env={NODE_ENV:"production",VERCEL_ENV:"production",VIVIAN_TASKS_PROD_ENABLED:"1",VIVIAN_TASKS_OWNER_EMAIL:"owner@example.test",VIVIAN_TASKS_OAUTH_CLIENT_ID:"demo-1234.apps.googleusercontent.com",VIVIAN_TASKS_OAUTH_CLIENT_SECRET:"synthetic-secret",VIVIAN_TASKS_VAULT_KEY:randomBytes(32).toString("base64")};
const c=config(env),u={id:"test-owner",email:c.email,email_confirmed_at:"confirmed",is_anonymous:false},a=owner(c,u,"synthetic-session");
const tok="never-a-real-access-token", refresh="never-a-real-refresh-token";
function store(){const rows=new Map, matches=(r,f)=>Object.entries(f).every(([k,v])=>r[k]===v);
  // PostgREST returns UTC +00:00, while JS serializes Z.
  const canonical=r=>({...r,expires_at:r.expires_at.replace("Z","+00:00")});
  return {rows,put:async r=>{rows.set(r.owner_id,canonical(r));},find:async f=>[...rows.values()].find(r=>matches(r,f))??null,
    advance:async(prev,next)=>{const r=rows.get(prev.owner_id);if(!r||r.txn!==prev.txn||r.phase!==prev.phase||Date.parse(r.expires_at)<=Date.now())return false;rows.set(r.owner_id,canonical(next));return true;},
    remove:async f=>{for(const[k,v] of rows)if(matches(v,f))rows.delete(k);}};}
function provider({scope=SCOPES.join(" "),who={sub:"test-google",email:c.email,email_verified:true},tokenExtra={},observe=()=>{}}={}){
  return async(url,opt)=>{assert.equal(opt.redirect,"error");assert.equal(opt.cache,"no-store");observe(url,opt);
    if(url==="https://oauth2.googleapis.com/token"){assert.equal(opt.body.get("redirect_uri"),CALLBACK);assert.equal(opt.body.get("code"),"test-code");return Response.json({access_token:tok,expires_in:3600,token_type:"Bearer",refresh_token:refresh,scope,...tokenExtra});}
    assert.equal(url,"https://openidconnect.googleapis.com/v1/userinfo");assert.equal(opt.headers.Authorization,"Bearer "+tok);return Response.json(who);};}
const query=s=>new URLSearchParams({state:new URL(s.url).searchParams.get("state"),code:"test-code"});
async function pending(options){const db=store(),b=broker(c,db,provider(options)),s=await b.start(a);return{db,b,s,q:query(s)};}
test("strict production config: preview/dev/bypass/missing or malformed vault key disabled",()=>{
  for(const v of [{NODE_ENV:"development"},{VERCEL_ENV:"preview"},{VIVIAN_TASKS_PROD_ENABLED:"0"},{DEV_BYPASS_LOGIN:"true"},{NEXT_PUBLIC_DEV_BYPASS_LOGIN:"true"},{VIVIAN_TASKS_VAULT_KEY:"secret"},{VIVIAN_TASKS_OWNER_EMAIL:""}])assert.equal(config({...env,...v}),null);
  assert.ok(c);
  assert.equal(c.personalMode,false);
  assert.equal(config({...env,VIVIAN_TASKS_OAUTH_PERSONAL_MODE:"true"}).personalMode,false);
  const personalEnv={...env,VIVIAN_TASKS_OAUTH_PERSONAL_MODE:"1",VIVIAN_TASKS_PERSONAL_CLIENT_ID:"personal-test.apps.googleusercontent.com",VIVIAN_TASKS_PERSONAL_CLIENT_SECRET:"different-fixture-secret"};
  assert.equal(config({...env,VIVIAN_TASKS_OAUTH_PERSONAL_MODE:"1"}),null);
  assert.equal(config({...personalEnv,VIVIAN_TASKS_PERSONAL_CLIENT_SECRET:undefined}),null);
  assert.equal(config({...personalEnv,VIVIAN_TASKS_PERSONAL_CLIENT_ID:env.VIVIAN_TASKS_OAUTH_CLIENT_ID}),null);
  const p=config(personalEnv);assert.equal(p.personalMode,true);assert.equal(p.clientId,personalEnv.VIVIAN_TASKS_PERSONAL_CLIENT_ID);assert.equal(p.secret,personalEnv.VIVIAN_TASKS_PERSONAL_CLIENT_SECRET);
  const rollback=config({...personalEnv,VIVIAN_TASKS_OAUTH_PERSONAL_MODE:"0"});assert.equal(rollback.clientId,env.VIVIAN_TASKS_OAUTH_CLIENT_ID);assert.equal(rollback.secret,env.VIVIAN_TASKS_OAUTH_CLIENT_SECRET);
});
test("requires real, confirmed Vivian identity and the one exact owner; no tier-wide permission",()=>{
  for(const x of [{id:""},{email:"another@example.test"},{email_confirmed_at:null},{is_anonymous:true},{id:"dev-local-preview"}])assert.equal(owner(c,{...u,...x},"session"),null);
  assert.equal(owner(c,u,"dev-bypass"),null); assert.equal(owner(c,u,""),null);assert.ok(a);
});
test("blocks cross-site mutation, missing Origin, wrong method and alternate host; callback navigation only",()=>{
  const req=(headers={},method="POST",url=ORIGIN)=>new Request(url,{method,headers:{host:new URL(ORIGIN).host,origin:ORIGIN,...headers}});
  assert.ok(safeRequest(req()));assert.ok(!safeRequest(req({origin:"https://example.test"})));
  assert.ok(!safeRequest(req({origin:""})));assert.ok(!safeRequest(req({"sec-fetch-site":"cross-site"})));
  assert.ok(!safeRequest(req({host:"preview.test"})));assert.ok(!safeRequest(req({},"GET")));assert.ok(!safeRequest(req({},"POST","https://preview.test")));
  assert.ok(safeRequest(req({"sec-fetch-mode":"navigate"},"GET"),true));assert.ok(!safeRequest(req({"sec-fetch-mode":"cors"},"GET"),true));
  assert.equal(cookie(req({cookie:COOKIE+"="+"a".repeat(43)+"; "+COOKIE+"="+"b".repeat(43)})),"");
});
test("OAuth state, cookie and PKCE are independent; atomic claim; access and refresh tokens stored encrypted; same verified owner across re-login",async()=>{
  let challenge="",exchanges=0;
  const {b,s,q,db}=await pending({observe:(url,opt)=>{if(url.includes("/token")){exchanges++;assert.equal(hash(opt.body.get("code_verifier")),challenge);}}});
  const params=new URL(s.url).searchParams;challenge=params.get("code_challenge");
  assert.equal(params.get("redirect_uri"),CALLBACK);assert.equal(params.get("scope"),SCOPES.join(" "));assert.equal(params.get("access_type"),"offline");assert.match(params.get("prompt"),/consent/);assert.equal(params.get("code_challenge_method"),"S256");assert.notEqual(params.get("state"),s.binder);
  const encoded=JSON.stringify([...db.rows.values()]);assert.ok(!encoded.includes(s.binder)&&!encoded.includes(params.get("state")));
  assert.equal(await b.returned(q,"wrong-cookie"),false);assert.equal(await b.returned(new URLSearchParams({code:"test-code",state:"invalid"}),s.binder),false);
  assert.equal(await b.returned(q,s.binder),true);assert.equal(await b.returned(q,s.binder),false);
  assert.ok(!JSON.stringify([...db.rows.values()]).includes("test-code"));
  await assert.rejects(b.finish({...a,session:"different-session"},s.binder),/expired/);
  await assert.rejects(b.finish({...a,id:"different-owner"},s.binder),/expired/);
  const results=await Promise.allSettled([b.finish(a,s.binder),b.finish(a,s.binder)]);assert.equal(results.filter(r=>r.status==="fulfilled").length,1);assert.equal(exchanges,1);
  const l=await b.lease(a);assert.equal(l.accessToken,tok);assert.ok(l.expiresAt<=Date.now()+3600000);assert.equal((await b.lease({...a,session:"new"})).accessToken,tok);
  assert.ok(!JSON.stringify([...db.rows.values()]).includes(tok));assert.ok(!JSON.stringify([...db.rows.values()]).includes(refresh));await b.disconnect(a);assert.equal(await b.lease(a),null);
});
test("denies excess/missing scopes, unverified/different account, or no refresh token",async()=>{
  for(const opt of [{scope:SCOPES.join(" ")+" https://www.googleapis.com/auth/tasks"},{scope:SCOPE},
      {who:{sub:"test",email:c.email,email_verified:false}},{who:{sub:"test",email:"other@example.test",email_verified:true}},
      {tokenExtra:{refresh_token:null}}]){
    const {b,s,q}=await pending(opt);assert.ok(await b.returned(q,s.binder));await assert.rejects(b.finish(a,s.binder));assert.equal(await b.lease(a),null);
  }
});
test("expired, cancelled, tampered or superseded OAuth flow cannot mint a new lease",async()=>{
  {const {b,s,q,db}=await pending();db.rows.get(a.id).expires_at="2000-01-01T00:00:00Z";assert.equal(await b.returned(q,s.binder),false);}
  {const {b,s,q,db}=await pending();q.set("error","access_denied");assert.equal(await b.returned(q,s.binder),false);assert.equal(db.rows.size,0);}
  {const {b,s,q,db}=await pending();db.rows.get(a.id).box="broken";await assert.rejects(b.returned(q,s.binder));assert.equal(await b.lease(a),null);}
  {const {b,s,q}=await pending();await b.start(a);assert.equal(await b.returned(q,s.binder),false);}
});
test("default Tasks MCP allows exactly one non-mutating call and projects fields",async()=>{
  const seen=[];const fake=async(input,o)=>{
    assert.equal(String(input),GOOGLE_TASKS_SELF_ENDPOINT);assert.equal(o.redirect,"error");assert.equal(new Headers(o.headers).get("Authorization"),"Bearer "+tok);
    const v=JSON.parse(o.body);if(v.method==="initialize")return Response.json({jsonrpc:"2.0",id:v.id,result:{protocolVersion:v.params.protocolVersion,capabilities:{tools:{}},serverInfo:{name:"mock",version:"1"}}});
    if(v.method==="notifications/initialized")return new Response(null,{status:202});
    assert.equal(v.method,"tools/call");seen.push(v.params);return Response.json({jsonrpc:"2.0",id:v.id,result:{content:[],structuredContent:{tasks:[{id:"sample",title:"Demo",description:"private",link:"private"},{id:"closed",completed:true}]}}});};
  const lease={ownerId:a.id,accessToken:tok,expiresAt:Date.now()+60000,grantedScopes:[SCOPE]};
  const r=await readAuthorizedDefaultTasks(a.id,lease,fake);assert.deepEqual(r.tasks,[{id:"sample",title:"Demo",status:"open"}]);assert.deepEqual(seen,[{name:"list_tasks",arguments:{pageSize:5,filter:{taskListId:"~default",state:"UNCOMPLETED",includeDeleted:false}}}]);
  const never=()=>{assert.fail("provider should not be called");};for(const l of [null,{...lease,ownerId:"different"},{...lease,expiresAt:0},{...lease,grantedScopes:[SCOPE,"extra"]}])assert.equal((await readAuthorizedDefaultTasks(a.id,l,never)).ok,false);
});
