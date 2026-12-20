import assert from "node:assert/strict";
import { test } from "node:test";
import { randomBytes } from "node:crypto";
import { createRequire } from "node:module";
import { build } from "esbuild";
const require=createRequire(import.meta.url);
const origin="https://vivianlabs.vercel.app";
const host=new URL(origin).host;
const workspace=(p)=>Object.fromEntries(Object.entries({
  OWNER_ENABLED:"1",OWNER_EMAIL:"owner@example.invalid",CLIENT_ID:"fixture-"+p+".apps.googleusercontent.com",
  CLIENT_SECRET:"fixture-"+p+"-secret-only",VAULT_KEY:randomBytes(32).toString("base64"),
}).map(([key,value])=>["VIVIAN_GOOGLE_"+p.toUpperCase()+"_"+key,value]));

test("native plugin route reuses verified owners, exposes only status/read, and returns the established read projections",async()=>{
  const stubs={
    marker:"export {}",
    taskStore:'export const taskStore=()=>({})',
    taskBroker:'export class Failure extends Error{}; export const broker=()=>({status:async a=>{globalThis.__nativePluginCalls.push(["tasks","status",a.id]);return true},lease:async a=>({txn:"read-only",ownerId:a.id}),current:async()=>true})',
    taskRead:'export const readAuthorizedDefaultTasks=async (owner,lease)=>{globalThis.__nativePluginCalls.push(["tasks","read",owner,lease.txn]);return {ok:true,tasks:[{id:"t",title:"Synthetic task",status:"open"}],moreAvailable:false}}',
    workspaceStore:'export const workspaceStore=(name,mode,grant)=>{if(grant!==undefined)throw Error("write store forbidden");return {name,mode}}',
    workspaceBroker:'export class WorkspaceFailure extends Error{}; export const makeBroker=(c,store)=>({status:async a=>{globalThis.__nativePluginCalls.push([store.name,"status",a.id]);return true},lease:async a=>({flow:"read-only",product:store.name,owner:a.id}),isCurrent:async()=>true})',
    workspaceRead:'export const readWorkspace=async (owner,lease,_fetch,selection)=>{globalThis.__nativePluginCalls.push([lease.product,"read",owner,lease.flow,selection]);return {ok:true,items:[{id:"w",title:"Synthetic "+lease.product}],moreAvailable:false}}',
  };
  const names=new Map([["server-only","marker"],
    ["@/lib/google-tasks/store","taskStore"],["@/lib/google-tasks/broker","taskBroker"],["@/lib/google-tasks/read","taskRead"],
    ["@/lib/google-workspace-prod/store","workspaceStore"],["@/lib/google-workspace-prod/broker","workspaceBroker"],["@/lib/google-workspace-prod/read","workspaceRead"]]);
  const built=await build({entryPoints:["app/api/android/plugins/[product]/[action]/route.ts"],bundle:true,write:false,platform:"node",format:"cjs",packages:"external",
    plugins:[{name:"native-plugin-no-live-provider",setup(p){
      p.onResolve({filter:/^(server-only|@\/lib\/google-(?:tasks|workspace-prod)\/(?:store|broker|read))$/},({path})=>({path:names.get(path),namespace:"fixture"}));
      p.onLoad({filter:/.*/,namespace:"fixture"},({path})=>({contents:stubs[path]}));
    }}]});
  const m={exports:{}};new Function("require","module","exports",built.outputFiles[0].text)(require,m,m.exports);
  const env={NODE_ENV:"production",VERCEL_ENV:"production",DEV_BYPASS_LOGIN:"false",NEXT_PUBLIC_DEV_BYPASS_LOGIN:"false",
    VIVIANAUTH_URL:"https://fixture-auth.example.invalid",VIVIAN_INTERNAL_TOKEN:"fixture-token",
    VIVIAN_TASKS_PROD_ENABLED:"1",VIVIAN_TASKS_OWNER_EMAIL:"owner@example.invalid",
    VIVIAN_TASKS_OAUTH_CLIENT_ID:"fixture-tasks.apps.googleusercontent.com",VIVIAN_TASKS_OAUTH_CLIENT_SECRET:"fixture-tasks-secret",
    VIVIAN_TASKS_VAULT_KEY:randomBytes(32).toString("base64"),...workspace("calendar"),...workspace("gmail")};
  const old=Object.fromEntries(Object.keys(env).map(k=>[k,process.env[k]])), fetch=globalThis.fetch;
  globalThis.__nativePluginCalls=[];
  let authCalls=0;
  const post=(product,action,who="owner-session",options={})=>m.exports.POST(new Request(origin+"/api/android/plugins/"+product+"/"+action+(options.query??""),{
    method:"POST",headers:{host,...(who?{authorization:"Bearer "+who}:{}),...options.headers},
    ...(options.body!==undefined?{body:options.body}:{}),
  }),{params:Promise.resolve({product,action})});
  try{
    Object.assign(process.env,env);
    globalThis.fetch=async(url,options)=>{
      assert.equal(String(url),"https://fixture-auth.example.invalid/api/verify");
      authCalls++;
      const value=options.headers.Authorization;
      if(value==="Bearer rejected-session")return Response.json({},{status:401});
      return Response.json({user:{id:value==="Bearer owner-session"?"verified-owner":"visitor",
        email:value==="Bearer owner-session"?"owner@example.invalid":"other@example.invalid",
        email_confirmed_at:"2026-12-20T00:00:00Z",is_anonymous:false}});
    };
    for(const action of ["start","finish","disconnect","write-status","send"])assert.equal((await post("gmail",action)).status,404);
    for(const details of [{headers:{origin}},{headers:{"sec-fetch-site":"same-origin"}},{headers:{cookie:"unused"}},{query:"?op=write"}])
      assert.equal((await post("tasks","read","owner-session",details)).status,404);
    assert.equal((await post("tasks","read","")).status,401);
    assert.equal(authCalls,0);
    assert.equal((await post("gmail","read","rejected-session")).status,401);
    assert.equal((await post("calendar","read","visitor-session")).status,404);
    assert.equal((await post("tasks","read","owner-session",{body:"{}"})).status,400);
    assert.equal((await post("calendar","read","owner-session",{body:'{"range":"today","timeZone":"Asia/Bangkok","calendarId":"other"}',headers:{"content-type":"application/json"}})).status,400);
    assert.deepEqual(globalThis.__nativePluginCalls,[]);
    const status=await post("calendar","status","owner-session",{body:"",headers:{"content-length":"0"}});
    assert.match(status.headers.get("cache-control"),/no-store/);
    assert.deepEqual(await status.json(),{connected:true,calendarRange:true});
    const calendar=await post("calendar","read","owner-session",{body:'{"range":"today","timeZone":"Asia/Bangkok"}',headers:{"content-type":"application/json"}});
    assert.equal(calendar.status,200);
    assert.deepEqual(globalThis.__nativePluginCalls.at(-1),["calendar","read","verified-owner","read-only",{range:"today",timeZone:"Asia/Bangkok"}]);
    const tasks=await post("tasks","read");assert.deepEqual((await tasks.json()).tasks,[{id:"t",title:"Synthetic task",status:"open"}]);
    const gmail=await post("gmail","read");assert.deepEqual((await gmail.json()).items,[{id:"w",title:"Synthetic gmail"}]);
  }finally{
    delete globalThis.__nativePluginCalls;
    globalThis.fetch=fetch;
    for(const [k,v] of Object.entries(old)){if(v===undefined)delete process.env[k];else process.env[k]=v;}
  }
});
