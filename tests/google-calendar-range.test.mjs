import { test } from "node:test";
import assert from "node:assert/strict";
import { buildCalendarWindow, calendarSelection, normalizeCalendarZone, readCalendarSelection }
  from "../lib/google-workspace-prod/calendar-range.ts";
import { readWorkspace } from "../lib/google-workspace-prod/read.ts";
import { SERVICES } from "../lib/google-workspace-prod/services.ts";

test("Calendar ranges start at local midnight, skip DST drift, and keep the last day inclusive",()=>{
  const inBangkok=new Date("2026-12-20T23:30:00Z");
  assert.deepEqual(buildCalendarWindow({range:"today",timeZone:"Asia/Bangkok"},inBangkok),
    {calendar:"primary",range:"today",timeZone:"Asia/Bangkok",firstDay:"2026-12-21",lastDay:"2026-12-21",
      startTime:"2026-12-21T00:00:00",endTime:"2026-12-22T00:00:00"});
  const inSpring=new Date("2027-03-12T02:30:00Z"); // Mar 11 locally, across US DST Mar 14
  const other=buildCalendarWindow({range:"afterToday7",timeZone:"America/New_York"},inSpring);
  const today=buildCalendarWindow({range:"today",timeZone:"America/New_York"},inSpring);
  assert.equal(other.startTime,today.endTime);
  assert.equal((Date.parse(other.lastDay)-Date.parse(other.firstDay))/86400000,6);
  const short=buildCalendarWindow({range:"next7",timeZone:"America/New_York"},inSpring);
  assert.equal(short.firstDay,"2027-03-11"); assert.equal(short.endTime,"2027-03-18T00:00:00");
  assert.equal(short.lastDay,"2027-03-17");
  const longer=buildCalendarWindow({range:"next90",timeZone:"America/New_York"},new Date("2026-10-30T21:30:00Z"));
  assert.equal(longer.startTime,"2026-10-30T00:00:00");assert.equal(longer.endTime,"2027-01-28T00:00:00");
  assert.equal(longer.lastDay,"2027-01-27");
  const past=buildCalendarWindow({range:"past30",timeZone:"Asia/Bangkok"},inBangkok);
  assert.equal(past.startTime,"2026-11-21T00:00:00");assert.equal(past.endTime,"2026-12-21T00:00:00");
  assert.equal(past.lastDay,"2026-12-20");
  const defaultWindow=buildCalendarWindow(undefined,inBangkok);
  assert.equal(defaultWindow.range,"next30");assert.equal(defaultWindow.firstDay,"2026-12-20");
  assert.equal(defaultWindow.endTime,"2027-01-19T00:00:00");
});

test("Calendar transport accepts only a tiny strict range/zone input, no arbitrary provider calendar/date/query",async()=>{
  const url="https://fixture.example.invalid/read";
  const post=(body,contentType="application/json")=>new Request(url,{method:"POST",body,headers:{"content-type":contentType}});
  assert.deepEqual(await readCalendarSelection(new Request(url,{method:"POST"})),{range:"next30",timeZone:"UTC"});
  assert.deepEqual(await readCalendarSelection(post('{"range":"past30","timeZone":"Asia/Bangkok"}')),{range:"past30",timeZone:"Asia/Bangkok"});
  assert.equal(normalizeCalendarZone("GMT+7"),null);
  assert.equal(normalizeCalendarZone("Asia/DoesNotExist"),null);
  assert.equal(normalizeCalendarZone("../../../UTC"),null);
  assert.equal(calendarSelection(90),null);
  for(const input of ["null","[]","{}",'{"range":"next365"}','{"range":7}','{"timeZone":"+07:00"}','{"calendarId":"some@example.invalid"}',
      '{"startTime":"1900-01-01"}','{"range":"today","pageToken":"not-accepted"}','"today"',JSON.stringify({timeZone:"A".repeat(900)})]){
    const actual=await readCalendarSelection(post(input));
    if(input==="{}")assert.deepEqual(actual,{range:"next30",timeZone:"UTC"});
    else assert.equal(actual,null);
  }
  assert.equal(await readCalendarSelection(post('{"range":"today"}',"text/plain")),null);
});

test("Calendar MCP exact args + useful metadata without exposing event internals or silently swallowing bad response shapes",async()=>{
  const lease={ownerId:"fixture-owner",product:"calendar",accessToken:"google-fixture-access",
    grantedScopes:[SERVICES.calendar.scope],expiresAt:Date.now()+60_000};
  const calls=[];
  let payload,serializeText=false;
  const fake=async(url,init)=>{
    assert.equal(String(url),SERVICES.calendar.endpoint);
    const req=JSON.parse(init.body);
    if(req.method==="initialize")return Response.json({jsonrpc:"2.0",id:req.id,result:{protocolVersion:req.params.protocolVersion,
      capabilities:{tools:{}},serverInfo:{name:"calendar-test",version:"1"}}});
    if(req.method==="notifications/initialized")return new Response(null,{status:202});
    assert.equal(req.method,"tools/call");assert.equal(req.params.name,"list_events");
    calls.push(req.params.arguments);
    return Response.json({jsonrpc:"2.0",id:req.id,result:serializeText?{content:[{type:"text",text:JSON.stringify(payload)}]}:
      {content:[],structuredContent:payload}});
  };
  const selection={range:"next30",timeZone:"Asia/Bangkok"};
  payload={summary:"Private calendar name",timeZone:"America/Los_Angeles",accessRole:"owner",nextPageToken:"private-token",
    events:[{id:"all-day",summary:"Fixture all-day",start:{date:"2026-12-21"},end:{date:"2026-12-22"},attendees:[{email:"private@example.invalid"}]},
      {id:"timed",summary:"Fixture timed",start:{dateTime:"2026-12-21T15:30:00+07:00"},end:{dateTime:"2026-12-21T16:30:00+07:00"},
        htmlLink:"https://private.invalid",description:"do not expose"},
      {id:"cancelled",summary:"Removed",status:"CANCELLED"}]};
  const current=await readWorkspace(lease.ownerId,lease,fake,selection);
  assert.equal(current.ok,true);assert.equal(current.moreAvailable,true);
  assert.equal(current.items.length,2);assert.deepEqual(current.items[0],{id:"all-day",title:"Fixture all-day",start:"2026-12-21",end:"2026-12-22"});
  assert.equal(current.items[1].start,"2026-12-21T15:30:00+07:00");
  assert.equal(current.calendarWindow.calendar,"primary");assert.equal(current.calendarWindow.calendarTimeZone,"America/Los_Angeles");
  assert.doesNotMatch(JSON.stringify(current),/private-token|do not expose|private\.invalid|Private calendar name/);
  assert.deepEqual(calls[0],{calendarId:"primary",pageSize:10,startTime:current.calendarWindow.startTime,endTime:current.calendarWindow.endTime,
    timeZone:"Asia/Bangkok",orderBy:"startTime"});
  assert.match(calls[0].startTime,/T00:00:00$/);
  payload={timeZone:"Asia/Bangkok",accessRole:"owner"};serializeText=true;
  const empty=await readWorkspace(lease.ownerId,lease,fake,{range:"past30",timeZone:"Asia/Bangkok"});
  assert.equal(empty.ok,true);assert.deepEqual(empty.items,[]);assert.equal(empty.moreAvailable,false);
  assert.equal(calls[1].orderBy,"startTimeDesc");
  payload={result:"misformed upstream reply"};serializeText=false;
  assert.deepEqual(await readWorkspace(lease.ownerId,lease,fake,selection),{ok:false,code:"unavailable"});
  payload={accessRole:"freeBusyReader",events:[]};
  assert.deepEqual(await readWorkspace(lease.ownerId,lease,fake,selection),{ok:false,code:"unavailable"});
  assert.deepEqual(await readWorkspace(lease.ownerId,{...lease,grantedScopes:["https://www.googleapis.com/auth/calendar.calendarlist.readonly"]},
    ()=>assert.fail("must not widen the grant"),selection),{ok:false,code:"reconnect"});
});
