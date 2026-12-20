// In-memory synthetic HTTP verification of the real Next route + Vivian authentication boundary.
// The store adapter is replaced at test bundle time; no switch/bypass exists in the deployed route.
import {test} from "node:test";
import assert from "node:assert/strict";
import {createRequire} from "node:module";
import {build} from "esbuild";
import {randomBytes} from "node:crypto";
const require=createRequire(import.meta.url);
test("Next route verifies Vivian bearer, hides non-owner, honors origin, exact callback and revocable source",async()=>{
  const compiled=await build({entryPoints:["app/api/google/tasks/[action]/route.ts"],bundle:true,write:false,platform:"node",format:"cjs",packages:"external",
    plugins:[{name:"synthetic",setup(b){b.onResolve({filter:/^server-only$/},()=>({path:"marker",namespace:"fixture"}));
      b.onResolve({filter:/^@\/lib\/google-tasks\/store$/},()=>({path:"store",namespace:"fixture"}));
      b.onLoad({filter:/.*/,namespace:"fixture"},args=>({contents:args.path==="store"?"export const taskStore=()=>globalThis.__syntheticTasksDb":"export {}"}));
    }}]});
  const env={NODE_ENV:"production",VERCEL_ENV:"production",VIVIAN_TASKS_PROD_ENABLED:"1",VIVIAN_TASKS_OWNER_EMAIL:"owner@example.test",
    VIVIAN_TASKS_OAUTH_CLIENT_ID:"demo-1234.apps.googleusercontent.com",VIVIAN_TASKS_OAUTH_CLIENT_SECRET:"fixture-only-secret",VIVIAN_TASKS_VAULT_KEY:randomBytes(32).toString("base64"),
    VIVIAN_TASKS_OAUTH_PERSONAL_MODE:"0",VIVIAN_TASKS_PERSONAL_CLIENT_ID:"",VIVIAN_TASKS_PERSONAL_CLIENT_SECRET:"",VIVIANAUTH_URL:"https://auth.example.test",VIVIAN_INTERNAL_TOKEN:"synthetic-only",DEV_BYPASS_LOGIN:"false",NEXT_PUBLIC_DEV_BYPASS_LOGIN:"false"};
  const prior=Object.fromEntries(Object.keys(env).map(k=>[k,process.env[k]]));const native=globalThis.fetch;
  const {exports:route}=(()=>{const m={exports:{}};new Function("require","module","exports",compiled.outputFiles[0].text)(require,m,m.exports);return m;})();
  const base="https://vivianlabs.vercel.app";let dbWrites=0, row=null;
  const matches=f=>row && Object.entries(f).every(([k,v])=>row[k]===v);
  const db={put:async(r)=>{dbWrites++;row=r;},find:async f=>matches(f)?row:null,advance:async(prev,next)=>{if(!matches({txn:prev.txn,phase:prev.phase}))return false;row=next;return true;},remove:async f=>{if(matches(f))row=null;}};globalThis.__syntheticTasksDb=db;
  const make=(action,token,origin=base,cookie="")=>route.POST(new Request(base+"/api/google/tasks/"+action,{method:"POST",headers:{host:"vivianlabs.vercel.app",origin,cookie,...(token?{authorization:"Bearer "+token}:{})}}),{params:Promise.resolve({action})});
  let ref=0;
  try{
    Object.assign(process.env,env);globalThis.fetch=async(input,opt)=>{
      if(String(input)==="https://oauth2.googleapis.com/token"){
        if(opt.body.get("grant_type")==="refresh_token"){ref++;return Response.json({error:"invalid_grant"},{status:400});}
        return Response.json({token_type:"Bearer",access_token:"synthetic-access-key",refresh_token:"synthetic-refresh-key",scope:"openid email https://www.googleapis.com/auth/tasks.readonly",expires_in:3600});
      }
      if(String(input)==="https://openidconnect.googleapis.com/v1/userinfo")return Response.json({sub:"demo",email:"owner@example.test",email_verified:true});
      if(String(input)==="https://tasksmcp.googleapis.com/mcp/v1self")return new Response("",{status:401});
      assert.equal(String(input),"https://auth.example.test/api/verify","test must not use actual network");
      assert.equal(opt.headers["X-Internal-Token"],"synthetic-only");
      const visitor=opt.headers.Authorization.split(" ")[1];
      if(visitor==="invalid")return Response.json({},{status:401});
      return Response.json({user:{id:"fake-"+visitor,email:visitor+"@example.test",email_confirmed_at:"verified",is_anonymous:false}});
    };
    assert.equal((await make("available",null)).status,401);
    assert.equal((await make("start","invalid")).status,401);
    assert.equal((await make("start","other")).status,404);
    assert.equal((await make("start","owner","https://wrong.test")).status,403);
    assert.equal((await make("delete","owner")).status,404);assert.equal(dbWrites,0);
    assert.deepEqual(await (await make("available","owner")).json(),{available:true});
    const r=await make("start","owner");assert.equal(r.status,200);const auth=new URL((await r.json()).url);
    assert.equal(auth.searchParams.get("redirect_uri"),base+"/api/google/tasks/callback");assert.match(r.headers.get("set-cookie"),/__Host-vivian-tasks-bind=/);
    assert.match(r.headers.get("set-cookie"),/HttpOnly/i);assert.match(r.headers.get("set-cookie"),/Secure/i);assert.match(r.headers.get("set-cookie"),/SameSite=lax/i);
    assert.equal(dbWrites,1);assert.equal(row.owner_id,"fake-owner");assert.equal(row.phase,"pending");
    assert.deepEqual(await (await make("status","owner")).json(),{connected:false});
    const need=(await make("read","owner"));assert.equal(need.status,409);assert.deepEqual(await need.json(),{code:"reconnect"});
    const binder=r.headers.get("set-cookie").split(";")[0], returnUrl=base+"/api/google/tasks/callback?code=fixture&state="+auth.searchParams.get("state");
    const returned=await route.GET(new Request(returnUrl,{headers:{host:"vivianlabs.vercel.app",cookie:binder}}),{params:Promise.resolve({action:"callback"})});
    assert.equal(returned.headers.get("location"),base+"/integrations/google-tasks?oauth=finish");
    assert.equal((await make("finish","other",base,binder)).status,404);
    assert.deepEqual(await (await make("finish","owner",base,binder)).json(),{connected:true});
    const invalid=await make("read","owner");assert.equal(invalid.status,409);assert.deepEqual(await invalid.json(),{code:"reconnect"});assert.equal(ref,1);
    assert.deepEqual(await (await make("status","owner")).json(),{connected:false});
    const stale=await route.GET(new Request(base+"/api/google/tasks/callback?state=invalid",{headers:{host:"vivianlabs.vercel.app"}}),{params:Promise.resolve({action:"callback"})});
    assert.equal(stale.status,303);assert.equal(stale.headers.get("location"),base+"/integrations/google-tasks?oauth=cancelled");
    process.env.VIVIAN_TASKS_OAUTH_PERSONAL_MODE="1";
    assert.equal((await make("start","owner")).status,404);
    process.env.VIVIAN_TASKS_PERSONAL_CLIENT_ID="separate-personal.apps.googleusercontent.com";
    process.env.VIVIAN_TASKS_PERSONAL_CLIENT_SECRET="never-exposed-personal-fixture";
    assert.equal((await make("start","other")).status,404);
    const personalStart=await make("start","owner");assert.equal(personalStart.status,200);
    const p=await personalStart.text();assert.equal(p.includes(process.env.VIVIAN_TASKS_PERSONAL_CLIENT_SECRET),false);
    const personalAuth=new URL(JSON.parse(p).url);
    assert.equal(personalAuth.searchParams.get("client_id"),process.env.VIVIAN_TASKS_PERSONAL_CLIENT_ID);
    assert.equal(personalAuth.searchParams.get("redirect_uri"),auth.searchParams.get("redirect_uri"));
    assert.equal(personalAuth.searchParams.get("scope"),auth.searchParams.get("scope"));
  }finally{globalThis.fetch=native;delete globalThis.__syntheticTasksDb;for(const[k,v] of Object.entries(prior)){if(v===undefined)delete process.env[k];else process.env[k]=v;}}
});