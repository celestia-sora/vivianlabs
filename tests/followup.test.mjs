import { test } from "node:test";
import assert from "node:assert/strict";
import { followup,memoryCommand } from "../lib/followup.ts";
import { loadSceneModule as load } from "./scene-module-loader.mjs";

test("weekday follows local dates, suppresses cancelled events and does not expose raw text", () => {
  const source = {id:7,content:"วันศุกร์นี้มีสัมภาษณ์งาน",created_at:"2026-01-05T12:00:00Z"};
  const now=new Date("2026-01-08T20:00:00Z");
  assert.deepEqual(followup([source],"Asia/Bangkok",now),{id:7,event:"interview",after:false});
  assert.equal(followup([source],"UTC",now),null);
  assert.equal(followup([{...source,content:"ยกเลิกสัมภาษณ์งานแล้ว"},source],"Asia/Bangkok",now),null);
  assert.equal(followup([source],"UTC",new Date("2026-01-10T20:00:00Z")).after,true);
  assert.equal(followup([source],"UTC",new Date("2026-01-11T20:00:00Z")),null);
});

test("forgetting commands only request a preview",()=>{
  assert.equal(memoryCommand("Vivian ลืมทุกอย่างเกี่ยวกับแฟนเก่าได้ไหม"),"แฟนเก่า");
  assert.equal(memoryCommand("forget everything about Paris"),"Paris");
  assert.equal(memoryCommand("ไม่อยากลืมเรื่องนี้"),null);
});

test("sleep job fails closed and runs per claimed account",async()=>{
  const users=[];
  const db={
    from(){return {delete(){return this},lt(){return {}},update(){return this},eq(){return {}}}},
    rpc:async()=>({data:[{owner_key:"one"},{owner_key:"two"}]})
  };
  const route=load("../app/api/memory/sleep/route.ts",{
    "@/lib/supabase-admin":{getSupabaseAdmin:()=>db},
    "@/lib/memory-v2":{memoryConsolidationEnabled:()=>true},
    "@/lib/memory-consolidation":{runConsolidation:async(_,owner)=>{users.push(owner);return {ok:true}}},
    "@/lib/refresh-memory":{}
  },{process:{env:{MEMORY_LIFECYCLE:"1",CRON_SECRET:"fixture"}}});
  assert.equal((await route.GET(new Request("https://fixture.invalid"))).status,401);
  assert.deepEqual(users,[]);
  const response=await route.GET(new Request("https://fixture.invalid",{headers:{authorization:"Bearer fixture"}}));
  assert.deepEqual(await response.json(),{claimed:2,completed:2});
  assert.deepEqual(users,["one","two"]);
});

test("reflection needs three distinct calendar days",()=>{
  const now=new Date("2026-01-08T08:00:00Z");
  const days=[7,6,5].map(id=>({id,content:"ฝึกภาษาอังกฤษ",created_at:"2026-01-0"+id+"T08:00:00Z"}));
  assert.equal(followup([days[0],days[0],days[1]],"UTC",now),null);
  assert.equal(followup(days,"UTC",now).event,"practice");
});

test("revision endpoint binds scope to the signed-in account and rejects changed plans", async()=>{
  let args;
  const route=load("../app/api/memory/lifecycle/route.ts",{
    "@/lib/auth/server":{requireAuthorizedUser:async()=>({user:{id:"owner"}})},
    "@/lib/supabase-admin":{getSupabaseAdmin:()=>({rpc:async(name,params)=>{
      assert.equal(name,"vivian_revise");args=params;
      return {data:params.p_confirm?{stale:true}:{token:"a".repeat(32)}};
    }})},
    "@/lib/memory-v2":{isSecretLike:()=>false},
    "@/lib/followup":{followup},
    "@/lib/rate-limit":{rateLimit:()=>({allowed:true})}
  },{process:{env:{MEMORY_LIFECYCLE:"1"}}});
  const call=body=>route.POST(new Request("https://fixture.invalid",{method:"POST",body:JSON.stringify(body)}));
  const body={action:"forget",find:"Orion",p_owner:"foreign"};
  assert.equal((await call({...body,find:" "})).status,400);
  const {token}=await (await call(body)).json();
  assert.equal(args.p_owner,"owner");
  assert.equal(args.p_confirm,null);
  assert.equal((await call({...body,token})).status,409);
});
