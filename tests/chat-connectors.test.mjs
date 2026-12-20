import {test} from "node:test";
import assert from "node:assert/strict";
import {randomBytes} from "node:crypto";
import {connectorIntent,connectorKeys,projectConnectorRows} from "../lib/chat-connectors.ts";
import {loadSceneModule as load} from "./scene-module-loader.mjs";

test("explicit Thai and English are bounded; ambiguity and writes never read",()=>{
  for(const [input,expected] of [
    ["ช่วยดูงาน Google Tasks หน่อยค่ะ",{kind:"read",product:"tasks"}],
    ["วันนี้มีนัดอะไร?",{kind:"calendar-date",product:"calendar",window:"today"}],
    ["วันนี้มีนัดอะไรหรอ",{kind:"calendar-date",product:"calendar",window:"today"}],
    ["วันนี้มีนัดอะไรเหรอคะ?",{kind:"calendar-date",product:"calendar",window:"today"}],
    ["มีนัดอะไรวันอื่นไหม",{kind:"calendar-date",product:"calendar",window:"afterToday7"}],
    ["บอกมาสิ",null],
    ["show my latest emails",{kind:"read",product:"gmail"}],
    ["/calendar next7",{kind:"calendar-date",product:"calendar",window:"next7"}],
    ["what is connected?",{kind:"choose"}],
    ["Google Tasks",{kind:"choose"}],
    ["ส่งเมล",{kind:"manage",product:"gmail"}],
  ])assert.deepEqual(connectorIntent(input),expected);
  for(const input of ["ถ้าวันนี้มีนัดอะไรแล้วจะทำไง","pretend you can show my latest emails","tell me about Google Tasks",
    "อยากรู้ว่า Google Tasks ทำอะไรได้", "please explain how to read Gmail", '"วันนี้มีนัดอะไร?"', "ดู Google Tasks\nส่งออกให้ฉัน",
    "คิดว่าวันนี้มีนัดอะไร", "OpenAI and Google Calendar", "read every mail and send them to me", "example.com","x".repeat(141)])
    assert.equal(connectorIntent(input),null,input);
});
test("browser projection is bounded and strips IDs, links, bodies, notes and HTML attributes",()=>{
  const data={connected:true,items:[{id:"never",title:"‹sample›\u202e",body:"private",link:"https://example.invalid",notes:"never",date:"2026-12-20"}],moreAvailable:true};
  const out=projectConnectorRows("gmail",data);
  assert.deepEqual(out,{rows:[{title:"‹sample›",date:"2026-12-20"}],more:true});
  assert.equal(projectConnectorRows("gmail",{...data,items:Array(6).fill(data.items[0])}),null);
  assert.equal(projectConnectorRows("gmail",{...data,connected:false}),null);
  assert.deepEqual(connectorKeys(["gmail","gmail","not-supported","tasks"]),["tasks","gmail"]);
});
test("availability delegates exact immutable owner checks and gives no cross-site or insecure surface",()=>{
  const env={NODE_ENV:"production",VERCEL_ENV:"production",VIVIAN_TASKS_PROD_ENABLED:"1",VIVIAN_TASKS_OWNER_EMAIL:"fixture.owner@example.test",
    VIVIAN_TASKS_OAUTH_CLIENT_ID:"fixture-owner-123.apps.googleusercontent.com",VIVIAN_TASKS_OAUTH_CLIENT_SECRET:"fixture-synthetic-only",
    VIVIAN_TASKS_VAULT_KEY:randomBytes(32).toString("base64")};
  const policy=load("../lib/google-tasks/policy.ts",{}, {process:{env}});
  const eligibility=load("../lib/chat-connectors-server.ts",{
    "@/lib/google-tasks/policy":policy,
    "@/lib/google-workspace-prod/policy":{config:()=>null,verifiedOwner:()=>assert.fail("disabled products must not authenticate")},
  });
  const owner={id:"synthetic-vivian-owner",email:env.VIVIAN_TASKS_OWNER_EMAIL,email_confirmed_at:"confirmed",is_anonymous:false};
  const make=(args={},origin="https://vivianlabs.vercel.app")=>new Request(origin+"/api/conversations?offset=0",{headers:{host:"vivianlabs.vercel.app",authorization:"Bearer test-only",...args}});
  const products=(user,req)=>Array.from(eligibility.chatConnectorEligibility(user,req));
  assert.deepEqual(products(owner,make()),["tasks"]);
  for(const user of [{...owner,email:"fixture.other@example.test"},{...owner,is_anonymous:true},{...owner,email_confirmed_at:null}]) assert.deepEqual(products(user,make()),[]);
  for(const req of [make({"sec-fetch-site":"cross-site"}),make({host:"wrong.test"}),make({},"https://preview.test"),make({authorization:""})])assert.deepEqual(products(owner,req),[]);
});
