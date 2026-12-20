// Real Next route bundled with isolated in-memory storage. No live network or accounts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { randomBytes } from "node:crypto";
import { build } from "esbuild";
const require=createRequire(import.meta.url);
const origin="https://vivianlabs.vercel.app";
const host=new URL(origin).host;
const appConfig=(product)=>{
  const prefix="VIVIAN_GOOGLE_"+product.toUpperCase()+"_";
  return {[prefix+"OWNER_ENABLED"]:"1",[prefix+"OWNER_EMAIL"]:"owner@example.invalid",
    [prefix+"CLIENT_ID"]:"fixture-"+product+".apps.googleusercontent.com",[prefix+"CLIENT_SECRET"]:"fixture-secret-"+product,
    [prefix+"VAULT_KEY"]:randomBytes(32).toString("base64"),[prefix+"WRITES_ENABLED"]:"1",
    [prefix+"PERSONAL_MODE"]:"0",[prefix+"PERSONAL_CLIENT_ID"]:"fixture-personal-"+product+".apps.googleusercontent.com",
    [prefix+"PERSONAL_CLIENT_SECRET"]:"fixture-only-personal-secret-"+product};
};
function mockStore(){
  let row=null;
  const matches=(f)=>row && Object.entries(f).every(([k,v])=>row[k]===v);
  return {putInitial:async(r)=>row={...r},find:async(f)=>matches(f)?{...row}:null,swap:async(before,after)=>{
    if(!matches(before))return false;row={...after};return true;
  },remove:async(f)=>{if(matches(f))row=null;}};
}
test("Calendar/Gmail routes use real auth, separate callbacks/cookies/rows, and expose no write or token path",async()=>{
  const built=await build({entryPoints:["app/api/google/workspace/[product]/[action]/route.ts"],bundle:true,write:false,platform:"node",format:"cjs",packages:"external",
    plugins:[{name:"OnlySyntheticStore",setup(plugin){
      plugin.onResolve({filter:/^server-only$/},()=>({path:"marker",namespace:"fixture"}));
      plugin.onResolve({filter:/^@\/lib\/google-workspace-prod\/store$/},()=>({path:"store",namespace:"fixture"}));
      plugin.onLoad({filter:/.*/,namespace:"fixture"},({path})=>({contents:path==="store"
        ?"export const workspaceStore=(name,mode)=>globalThis.__workspaceTestStores[name][mode]":"export {}"}));
    }}]});
  const m={exports:{}};new Function("require","module","exports",built.outputFiles[0].text)(require,m,m.exports);const route=m.exports;
  const env={NODE_ENV:"production",VERCEL_ENV:"production",DEV_BYPASS_LOGIN:"false",NEXT_PUBLIC_DEV_BYPASS_LOGIN:"false",
    VIVIANAUTH_URL:"https://fixture-auth.example.invalid",VIVIAN_INTERNAL_TOKEN:"fixture-only",...appConfig("calendar"),...appConfig("gmail")};
  const previous=Object.fromEntries(Object.keys(env).map((key)=>[key,process.env[key]]));
  const native=globalThis.fetch;
  const calls=[],calendarQueries=[];
  globalThis.__workspaceTestStores={calendar:{testing:mockStore(),personal:mockStore()},gmail:{testing:mockStore(),personal:mockStore()}};
  const params=(product,action)=>({params:Promise.resolve({product,action})});
  const url=(product,action)=>origin+"/api/google/workspace/"+product+"/"+action;
  const post=(product,action,login,options={})=>route.POST(new Request(url(product,action),{
    method:"POST",headers:{host,origin:options.origin??origin,...(login?{authorization:"Bearer "+login}:{}),...(options.cookie?{cookie:options.cookie}:{}),...(options.body?{"content-type":"application/json"}:{})},
    ...(options.body?{body:JSON.stringify(options.body)}:{}),
  }),params(product,action));
  const get=(product,action,query={},cookie="")=>route.GET(new Request(url(product,action)+"?"+new URLSearchParams(query),{
    headers:{host,...(cookie?{cookie}:{}),"sec-fetch-site":"cross-site","sec-fetch-mode":"navigate"},
  }),params(product,action));
  try{
    Object.assign(process.env,env);
    globalThis.fetch=async(input,init)=>{
      const target=new URL(String(input));calls.push(target.origin+target.pathname);
      if(target.origin==="https://fixture-auth.example.invalid"){
        assert.equal(init.headers["X-Internal-Token"],"fixture-only");
        const visitor=init.headers.Authorization.split(" ")[1];
        if(visitor==="invalid")return Response.json({},{status:401});
        const allowed=/^owner-(?:first|new)$/.test(visitor);
        return Response.json({user:{id:allowed?"fixture-owner":"some-other",email:allowed?"owner@example.invalid":"other@example.invalid",
          email_confirmed_at:"2026-12-20T00:00:00Z",is_anonymous:false}});
      }
      if(target.hostname==="oauth2.googleapis.com"){
        assert.equal(target.pathname,"/token");assert.equal(init.redirect,"error");
        const product=init.body.get("client_id").includes("calendar")?"calendar":"gmail";
        assert.equal(init.body.get("redirect_uri"),url(product,"callback"));
        assert.equal(init.body.get("grant_type"),"authorization_code");
        return Response.json({access_token:"fixture-access-"+product,refresh_token:"fixture-refresh-"+product,expires_in:3600,token_type:"Bearer",
          scope:"openid email https://www.googleapis.com/auth/"+(product==="calendar"?"calendar.events.readonly":"gmail.messages.readonly")});
      }
      if(target.href==="https://openidconnect.googleapis.com/v1/userinfo"){
        assert.equal(init.redirect,"error");return Response.json({sub:"verified-provider-owner",email:"owner@example.invalid",email_verified:true});
      }
      const product=target.hostname==="calendarmcp.googleapis.com"?"calendar":target.hostname==="gmailmcp.googleapis.com"?"gmail":null;
      assert.ok(product,"test has no real network path");
      assert.equal(target.pathname,"/mcp/v1self");
      assert.equal(new Headers(init.headers).get("Authorization"),"Bearer fixture-access-"+product);
      const req=JSON.parse(init.body);
      if(req.method==="initialize")return Response.json({jsonrpc:"2.0",id:req.id,result:{
        protocolVersion:req.params.protocolVersion,capabilities:{tools:{}},serverInfo:{name:"mock-ui-test",version:"1"},
      }});
      if(req.method==="notifications/initialized") return new Response(null,{status:202});
      assert.equal(req.params.name,product==="calendar"?"list_events":"search_threads");
      if(product==="calendar"){
        assert.equal(req.params.arguments.calendarId,"primary");
        assert.equal(req.params.arguments.pageSize,10);
        assert.equal(req.params.arguments.pageToken,undefined);
        assert.match(req.params.arguments.startTime,/T00:00:00$/);
        assert.match(req.params.arguments.endTime,/T00:00:00$/);
        calendarQueries.push(req.params.arguments);
      }
      const data=product==="calendar"?{events:[{id:"cal-event",summary:"Owner event",attendees:[{email:"secret"}]}]}
        :{threads:[{id:"mail-id",messages:[{subject:"Owner subject",plaintextBody:"private-draft"}]}]};
      return Response.json({jsonrpc:"2.0",id:req.id,result:{content:[],structuredContent:data}});
    };
    assert.equal((await post("calendar","available",null)).status,401);
    assert.equal((await post("calendar","available","invalid")).status,401);
    assert.equal((await post("gmail","start","visitor")).status,404);
    assert.equal((await post("calendar","start","owner-first",{origin:"https://else.invalid"})).status,403);
    assert.equal((await post("drive","available","owner-first")).status,404);
    assert.equal((await post("gmail","send","owner-first")).status,404);
    assert.equal((await post("calendar","write","owner-first")).status,404);
    for(const product of ["calendar","gmail"]) {
      const start=await post(product,"start","owner-first");
      assert.equal(start.status,200);
      const a=new URL((await start.json()).url);
      assert.equal(a.searchParams.get("redirect_uri"),url(product,"callback"));
      assert.equal(a.searchParams.get("access_type"),"offline");
      assert.equal(a.searchParams.get("scope").includes("gmail.send"),false);
      const cookie=start.headers.get("set-cookie").split(";")[0];
      assert.match(cookie,new RegExp("^__Host-vivian-google-"+product+"="));
      assert.match(start.headers.get("set-cookie"),/secure; httponly|httponly; secure/i);
      const q={state:a.searchParams.get("state"),code:"only-fixture-code"};
      const other=product==="gmail"?"calendar":"gmail";
      const wrong=await get(other,"callback",q,cookie);
      assert.match(wrong.headers.get("Location"),/oauth=cancelled/);
      const ret=await get(product,"callback",q,cookie);
      assert.equal(ret.headers.get("Location"),origin+"/integrations/workspace/"+product+"?oauth=finish");
      assert.equal((await post(product,"finish","owner-new",{cookie})).status,409);
      assert.equal((await post(product,"finish","owner-first",{cookie})).status,200);
      const read=await post(product,"read","owner-new");
      assert.equal(read.status,200);
      const text=await read.text();
      assert.match(text,product==="calendar"?/Owner event/:/Owner subject/);
      assert.doesNotMatch(text,/fixture-access|fixture-refresh|private-draft|attendees/);
    }

    const baseline=calendarQueries.length;
    assert.equal((await post("calendar","read","owner-new",{body:{range:"next365"}})).status,400);
    assert.equal((await post("calendar","read","owner-new",{body:{range:"today",calendarId:"outside"}})).status,400);
    assert.equal(calendarQueries.length,baseline);
    const todayRead=await post("calendar","read","owner-new",{body:{range:"today",timeZone:"Asia/Bangkok"}});
    assert.equal(todayRead.status,200);
    const today=(await todayRead.json()).calendarWindow;
    assert.equal(today.range,"today");assert.equal(today.calendar,"primary");assert.equal(today.firstDay,today.lastDay);
    assert.equal(calendarQueries.at(-1).timeZone,"Asia/Bangkok");
    assert.equal(calendarQueries.at(-1).startTime,today.startTime);
    assert.equal(calendarQueries.at(-1).endTime,today.endTime);

    process.env.VIVIAN_GOOGLE_CALENDAR_PERSONAL_MODE="1";
    delete process.env.VIVIAN_GOOGLE_CALENDAR_PERSONAL_CLIENT_ID;
    assert.equal((await post("calendar","available","owner-new")).status,404);
    process.env.VIVIAN_GOOGLE_CALENDAR_PERSONAL_CLIENT_ID=env.VIVIAN_GOOGLE_CALENDAR_PERSONAL_CLIENT_ID;
    assert.deepEqual(await (await post("calendar","status","owner-new")).json(),{connected:false,calendarRange:true});
    const start=await post("calendar","start","owner-new");
    assert.equal(start.status,200);
    const consent=new URL((await start.json()).url);
    assert.equal(consent.searchParams.get("client_id"),env.VIVIAN_GOOGLE_CALENDAR_PERSONAL_CLIENT_ID);
    const binder=start.headers.get("set-cookie").split(";")[0];
    assert.match((await get("calendar","callback",{state:consent.searchParams.get("state"),code:"fixture-personal-code"},binder))
      .headers.get("Location"),/oauth=finish/);
    assert.equal((await post("calendar","finish","owner-new",{cookie:binder})).status,200);
    assert.deepEqual(await (await post("calendar","status","owner-first")).json(),{connected:true,calendarRange:true});
    process.env.VIVIAN_GOOGLE_CALENDAR_PERSONAL_MODE="0";
    assert.deepEqual(await (await post("calendar","status","owner-new")).json(),{connected:true,calendarRange:true});
    assert.deepEqual(await (await post("calendar","disconnect","owner-new")).json(),{connected:false});
    process.env.VIVIAN_GOOGLE_CALENDAR_PERSONAL_MODE="1";
    assert.deepEqual(await (await post("calendar","status","owner-new")).json(),{connected:false,calendarRange:true});
    assert.deepEqual(await (await post("gmail","status","owner-new")).json(),{connected:true});
    assert.equal((await post("calendar","read","owner-new")).status,409);
    assert.ok(calls.includes("https://gmailmcp.googleapis.com/mcp/v1self"));
  }finally{globalThis.fetch=native;delete globalThis.__workspaceTestStores;
    for(const[k,v]of Object.entries(previous))if(v===undefined)delete process.env[k];else process.env[k]=v;}
});
