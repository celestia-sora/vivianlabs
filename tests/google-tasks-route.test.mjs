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
    VIVIANAUTH_URL:"https://auth.example.test",VIVIAN_INTERNAL_TOKEN:"synthetic-only",DEV_BYPASS_LOGIN:"false",NEXT_PUBLIC_DEV_BYPASS_LOGIN:"false"};
  const prior=Object.fromEntries(Object.keys(env).map(k=>[k,process.env[k]]));const native=globalThis.fetch;
  const {exports:route}=(()=>{const m={exports:{}};new Function("require","module","exports",compiled.outputFiles[0].text)(require,m,m.exports);return m;})();
  const base="https://vivianlabs.vercel.app";let dbWrites=0, row=null;
  const db={put:async(r)=>{dbWrites++;row=r;},find:async()=>null};globalThis.__syntheticTasksDb=db;
  const make=(action,token,origin=base)=>route.POST(new Request(base+"/api/google/tasks/"+action,{method:"POST",headers:{host:"vivianlabs.vercel.app",origin,...(token?{authorization:"Bearer "+token}:{})}}),{params:Promise.resolve({action})});
  try{
    Object.assign(process.env,env);globalThis.fetch=async(input,opt)=>{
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
    assert.deepEqual(await (await make("read","owner")).json(),{connected:false});
    const stale=await route.GET(new Request(base+"/api/google/tasks/callback?state=invalid",{headers:{host:"vivianlabs.vercel.app"}}),{params:Promise.resolve({action:"callback"})});
    assert.equal(stale.status,303);assert.equal(stale.headers.get("location"),base+"/integrations/google-tasks?oauth=cancelled");
  }finally{globalThis.fetch=native;delete globalThis.__syntheticTasksDb;for(const[k,v] of Object.entries(prior)){if(v===undefined)delete process.env[k];else process.env[k]=v;}}
});