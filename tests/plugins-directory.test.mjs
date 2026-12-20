import assert from "node:assert/strict";
import { test } from "node:test";
import { GOOGLE_MCP_TOOLS,loadPluginDirectory } from "../lib/plugins/directory.ts";

const tasks=GOOGLE_MCP_TOOLS.tasks,calendar=GOOGLE_MCP_TOOLS.calendar,gmail=GOOGLE_MCP_TOOLS.gmail;
const schedule=tasks.permissions[0],edit=calendar.permissions[0],draft=gmail.permissions[0],send=gmail.permissions[1];

function fixture(routes){
  const calls=[];
  const fetcher=async(path,init)=>{
    calls.push(path);
    assert.equal(init.method,"POST");assert.equal(init.cache,"no-store");assert.equal(init.redirect,"error");
    assert.equal(init.headers.Authorization,"Bearer exact-fixture-session");assert.equal(init.body,undefined);
    assert.ok(path.startsWith("/api/google/") && /(?:\/|-)status$/.test(path));
    const response=routes[path];
    if(!response)throw Error("Unexpected condition on status");
    if(response instanceof Error)throw response;
    return Response.json(response[1]??{},{status:response[0]});
  };
  return {calls,fetcher};
}
test("Plugins lists only owner-visible metadata statuses and approved links; it never reads or grants Google access",async()=>{
  const r=fixture({
    [tasks.status]:[200,{connected:true,tasks:["private not for UI"],token:"never-return"}],
    [calendar.status]:[200,{connected:false,calendarRange:true}],
    [gmail.status]:[200,{connected:true,body:"private not for UI"}],
    [schedule.status]:[200,{connected:true}],
    [edit.status]:[200,{connected:false}],
    [draft.status]:[200,{connected:false}],
    [send.status]:[404,{code:"not-available"}],
  });
  const result=await loadPluginDirectory("exact-fixture-session",r.fetcher);
  assert.deepEqual(result,{kind:"ready",partial:false,tools:[
    {id:"tasks",state:"connected",permissions:[{id:"tasksSchedule",state:"connected"}]},
    {id:"calendar",state:"not-connected",permissions:[{id:"calendarEdit",state:"not-connected"}]},
    {id:"gmail",state:"connected",permissions:[{id:"gmailDraft",state:"not-connected"}]},
  ]});
  assert.doesNotMatch(JSON.stringify(result),/token|private/);
  assert.deepEqual(r.calls.sort(),[tasks.status,schedule.status,calendar.status,edit.status,gmail.status,draft.status,send.status].sort());
});

test("Plugins omits disabled/other-account products and skips their permission checks; signed-out is not empty",async()=>{
  const current=fixture({[tasks.status]:[404], [calendar.status]:[403], [gmail.status]:[404]});
  assert.equal((await loadPluginDirectory("exact-fixture-session",current.fetcher)).kind,"empty");
  assert.deepEqual(current.calls,[tasks.status,calendar.status,gmail.status]);
  assert.equal((await loadPluginDirectory(null,()=>assert.fail("No request should be started when logged out"))).kind,"sign-in");
  const loggedOut=fixture({[tasks.status]:[401], [calendar.status]:[401], [gmail.status]:[401]});
  assert.deepEqual(await loadPluginDirectory("exact-fixture-session",loggedOut.fetcher),{kind:"sign-in",tools:[],partial:false});
});
test("Plugins keeps honest partial and login states for malformed payloads, network errors and an expired Vivian session",async()=>{
  const r=fixture({[tasks.status]:[503], [calendar.status]:[200,{unexpected:"data"}], [gmail.status]:[200,{connected:true}],
    [draft.status]:new Error("request interrupted"), [send.status]:[200,{connected:false}]});
  assert.deepEqual(await loadPluginDirectory("exact-fixture-session",r.fetcher),{kind:"ready",partial:true,tools:[
    {id:"gmail",state:"connected",permissions:[{id:"gmailSend",state:"not-connected"}]},
  ]});
  const lost=fixture({[tasks.status]:[404],[calendar.status]:[404],[gmail.status]:[200,{connected:true}],[draft.status]:[200,{connected:true}],[send.status]:[401]});
  assert.deepEqual(await loadPluginDirectory("exact-fixture-session",lost.fetcher),{kind:"sign-in",tools:[],partial:false});
});
