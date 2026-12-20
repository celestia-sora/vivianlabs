import { timingSafeEqual } from "node:crypto";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { z } from "zod";
import { hash,opaque,open,seal,type Actor,type Config } from "./policy.ts";
import { WRITE_SCOPE,taskWriteJournalOwner,type Grant } from "./write-auth.ts";
import { GOOGLE_TASKS_SELF_ENDPOINT } from "./read.ts";

const id = z.string().regex(/^[\x21-\x7e]{1,150}$/);
const day = z.iso.date();
const clock = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d$/);
const zone = z.string().regex(/^[A-Za-z0-9_+\/-]{1,80}$/);
const time = { scheduledDate:day, scheduledTime:clock, timeZone:zone };
const draftSchema = z.discriminatedUnion("operation", [
  z.strictObject({operation:z.literal("create"), title:z.string().trim().min(1).max(200), ...time}),
  z.strictObject({operation:z.literal("reschedule"), taskId:id, ...time}),
]);
const taskSchema = z.object({
  id, taskListId:id, lastModified:z.iso.datetime().optional(), title:z.string().max(1024).optional(),
  completed:z.boolean().optional(), deleted:z.boolean().optional(),
  deadlineDate:day.optional(), scheduledDate:day.optional(), scheduledTime:clock.optional(), timeZone:zone.optional(),
  recurrenceRule:z.unknown().optional(), parentTaskId:id.optional(), assignmentInfo:z.unknown().optional(),
});
type Task = z.infer<typeof taskSchema>;
type Draft = z.infer<typeof draftSchema>;
type Readback = Pick<Task,"id"|"taskListId"|"title"|"scheduledDate"|"scheduledTime"|"timeZone"|"deadlineDate">;
const asProjection = ({id,taskListId,title,scheduledDate,scheduledTime,timeZone,deadlineDate}:Task):Readback =>
  ({id,taskListId,title,scheduledDate,scheduledTime,timeZone,deadlineDate});

function dateToEpoch(draft: Pick<Draft,"scheduledDate"|"scheduledTime"|"timeZone">) {
  try {
    const wall = draft.scheduledDate + "T" + draft.scheduledTime;
    const guess = Date.parse(wall+"Z");
    const fmt = new Intl.DateTimeFormat("en-CA", {timeZone:draft.timeZone, calendar:"iso8601", numberingSystem:"latn", hourCycle:"h23",
      year:"numeric", month:"2-digit", day:"2-digit", hour:"2-digit", minute:"2-digit", second:"2-digit"});
    const wallAt = (epoch:number) => {
      const x = Object.fromEntries(fmt.formatToParts(epoch).map(({type,value})=>[type,value]));
      return x.year+"-"+x.month+"-"+x.day+"T"+x.hour+":"+x.minute+":"+x.second;
    };
    const matches = new Set<number>();
    for (const hours of [-36,-12,0,12,36]) {
      const probe = guess+hours*3_600_000;
      const instant = guess-(Date.parse(wallAt(probe)+"Z")-probe);
      if (wallAt(instant) === wall) matches.add(instant);
    }
    return matches.size===1 ? [...matches][0] : NaN; // Reject ambiguous/non-existent DST times.
  } catch { return NaN; }
}
function validSchedule(draft:Draft, now:number) {
  const at = dateToEpoch(draft);
  return Number.isFinite(at) && at > now + 5_000 && at <= now + 366*86400000;
}
function sameZone(a:string|undefined,b:string) {
  try { return !!a && new Intl.DateTimeFormat("en",{timeZone:a}).resolvedOptions().timeZone ===
    new Intl.DateTimeFormat("en",{timeZone:b}).resolvedOptions().timeZone; } catch { return false; }
}
const ordinary = (t:Task) => !t.deleted && !t.completed && t.recurrenceRule === undefined &&
  t.parentTaskId === undefined && t.assignmentInfo === undefined;


type Call = (name:"get_task"|"create_task"|"update_task", args:Record<string,string>)=>Promise<Task|null>;
async function withClient<T>(lease:Grant, fetcher:typeof fetch, execute:(call:Call, sent:()=>boolean, member:(id:string)=>Promise<string|undefined>, list:()=>Promise<Readback[]|null>)=>Promise<T>) {
  const deadline = AbortSignal.timeout(11_000);
  let mutationSent = false;
  const client = new Client({name:"vivian-confirmed-google-tasks",version:"0.0.1"});
  const transport = new StreamableHTTPClientTransport(new URL(GOOGLE_TASKS_SELF_ENDPOINT), {
    requestInit:{headers:{Authorization:"Bearer "+lease.accessToken}},
    fetch:async (input,options) => {
      const url = typeof input==="string" ? input : input.href;
      if (url !== GOOGLE_TASKS_SELF_ENDPOINT || options?.method !== "POST" || typeof options.body !== "string") throw new Error("egress");
      const envelope = JSON.parse(options.body);
      if (envelope.method === "tools/call") {
        if (!["get_task","list_tasks","create_task","update_task"].includes(envelope.params?.name)) throw new Error("tool not allowed");
        if (envelope.params.name === "create_task" || envelope.params.name === "update_task") {
          if (mutationSent) throw new Error("never replay a write");
          mutationSent = true;
        }
      } else if (!["initialize","notifications/initialized"].includes(envelope.method)) throw new Error("method not allowed");
      return fetcher(input, {...options, redirect:"error",cache:"no-store",signal:options.signal ? AbortSignal.any([options.signal,deadline]):deadline});
    },
  });
  const rawCall = async (name:"get_task"|"list_tasks"|"create_task"|"update_task",args:Record<string,unknown>) => {
    try {
      const output = await client.callTool({name,arguments:args},undefined,{timeout:3500,signal:deadline,resetTimeoutOnProgress:false});
      if (output.isError) return null;
      let raw = output.structuredContent;
      if (raw === undefined && Array.isArray(output.content) && output.content.length === 1 && output.content[0]?.type === "text" &&
          typeof output.content[0].text === "string" && output.content[0].text.length <= 65536) raw = JSON.parse(output.content[0].text);
      return raw;
    } catch { return null; }
  };
  const call:Call=async(name,args)=>{
    const task=taskSchema.safeParse(await rawCall(name,args));return task.success?task.data:null;
  };
  async function list() {
    const raw=await rawCall("list_tasks",{pageSize:5,filter:{taskListId:"~default",state:"UNCOMPLETED",includeDeleted:false}});
    const parsed=z.object({tasks:z.array(taskSchema).max(5).default([])}).safeParse(raw);
    return parsed.success ? parsed.data.tasks.filter(ordinary).map(asProjection):null;
  }
  async function member(idValue:string) {return (await list())?.find(row=>row.id===idValue)?.taskListId;}
  try {
    await client.connect(transport,{timeout:2500,signal:deadline});
    return await execute(call,()=>mutationSent,member,list);
  } finally { await client.close().catch(()=>undefined); }
}



export type RecordRow={owner_id:string;txn:string;session_hash:string;browser_hash:string;phase:"lease";expires_at:string;box:string};
export type Journal={find(owner:string):Promise<RecordRow|null>;insert(row:RecordRow):Promise<boolean>;cas(before:RecordRow,after:RecordRow):Promise<boolean>};
type Plan = {
  type:"ready"; confirmationHash:string; leaseId:string; browserSession:string; expiresAt:number; draft:Draft; before?:Task;
};
type Result = {type:"inflight"|"unknown"; leaseId:string; startedAt:number}|{type:"settled"; at:number};
type Entry=Plan|Result;
type Ready = { confirmation:string; operation:Draft["operation"]; title:string; before?:Readback; scheduledDate:string; scheduledTime:string; timeZone:string };
type Code="invalid"|"stale"|"busy"|"unknown"|"unavailable"|"unsupported";
type Resp<T>={ok:true; data:T}|{ok:false;code:Code};
const fail=(code:Code)=>({ok:false,code} as const);
const ok=<T>(data:T)=>({ok:true,data} as const);

function journalContext(c:Config,row:RecordRow) {
  // The owner namespace intentionally survives changing sessions or Google OAuth leases.
  return JSON.stringify(["tasks-write-journal-v1",c.email,row.owner_id,row.txn,row.phase,row.session_hash,row.browser_hash,Date.parse(row.expires_at)]);
}
function sameVersion(a:Task,b:Task) {
  return a.lastModified===b.lastModified && a.id===b.id && a.taskListId===b.taskListId &&
    a.title===b.title && a.deadlineDate===b.deadlineDate && a.scheduledDate===b.scheduledDate &&
    a.scheduledTime===b.scheduledTime && a.timeZone===b.timeZone;
}
function checkLease(a:Actor,l:Grant,now:number) {
  return l.ownerId===a.id && l.grantedScopes.length===1 && l.grantedScopes[0]===WRITE_SCOPE &&
    l.expiresAt>now+5000 && /^[A-Za-z0-9._~+/=-]{8,4096}$/.test(l.accessToken);
}
function safelySame(a:string,b:string) {
  return a.length===b.length&&timingSafeEqual(Buffer.from(a),Buffer.from(b));
}
export function writeWorkflow(c:Config,journal:Journal,now=Date.now,fetcher:typeof fetch=fetch) {
  async function get(a:Actor) {
    const row=await journal.find(taskWriteJournalOwner(a.id));
    if(!row)return {row:null,value:null};
    const value=JSON.parse(open(c,journalContext(c,row),row.box)) as Entry;
    return {row,value};
  }
  function encode(a:Actor,value:Entry):RecordRow {
    const row:RecordRow={owner_id:taskWriteJournalOwner(a.id),session_hash:a.session,phase:"lease",
      txn:opaque(),browser_hash:opaque(),expires_at:"9999-12-31T00:00:00.000Z",box:""};
    return {...row,box:seal(c,journalContext(c,row),JSON.stringify(value))};
  }
  const save=(a:Actor,prev:RecordRow|null,value:Entry)=>{
    const row=encode(a,value);
    return prev?journal.cas(prev,row):journal.insert(row);
  };
  async function prepare(a:Actor,lease:Grant,raw:unknown,current:()=>Promise<boolean>):Promise<Resp<Ready>>{
    if(!checkLease(a,lease,now())||!(await current()))return fail("stale");
    const checked=draftSchema.safeParse(raw);
    if(!checked.success||!validSchedule(checked.data,now()))return fail("invalid");
    const draft=checked.data;
    const {row,value}=await get(a);
    if(value?.type==="unknown")return fail("unknown");
    if(value?.type==="inflight")return fail(now()-value.startedAt<45000?"busy":"unknown");
    let before:Task|undefined;
    if(draft.operation==="reschedule"){
      try{
        const candidate=await withClient(lease,fetcher,async (call,_sent,member)=>{
          const listId=await member(draft.taskId);
          if(!listId)return null;
          const task=await call("get_task",{taskId:draft.taskId});
          return task?.taskListId===listId?task:null;
        });
        if(!candidate||candidate.id!==draft.taskId||!candidate.lastModified)return fail("stale");
        if(!ordinary(candidate))return fail("unsupported");
        before=candidate;
      }catch{return fail("unavailable");}
    }
    if(!(await current())||!checkLease(a,lease,now()))return fail("stale");
    const confirmation=opaque();
    const plan:Plan={type:"ready",confirmationHash:hash(confirmation),leaseId:lease.txn,browserSession:a.session,
      expiresAt:Math.min(now()+120000,lease.expiresAt-5000),draft,before};
    if(!(await save(a,row,plan)))return fail("stale");
    return ok({confirmation,operation:draft.operation,title:(draft.operation==="create"?draft.title:before?.title)?.trim().slice(0,200)||"(Untitled)",
      ...(before?{before:asProjection(before)}:{}),scheduledDate:draft.scheduledDate,scheduledTime:draft.scheduledTime,timeZone:draft.timeZone});
  }
  async function commit(a:Actor,lease:Grant,raw:unknown,current:()=>Promise<boolean>):Promise<Resp<Readback>>{
    if(!checkLease(a,lease,now())||!(await current()))return fail("stale");
    const data=z.strictObject({confirmation:z.string().regex(/^[A-Za-z0-9_-]{43}$/)}).safeParse(raw);
    if(!data.success)return fail("invalid");
    const {row,value}=await get(a);
    if(value?.type==="unknown")return fail("unknown");
    if(value?.type==="inflight")return fail(now()-value.startedAt<45000?"busy":"unknown");
    if(!row||value?.type!=="ready"||value.leaseId!==lease.txn||value.browserSession!==a.session||
       value.expiresAt<=now()||!safelySame(value.confirmationHash,hash(data.data.confirmation)))return fail("stale");
    const {draft,before}=value;
    if(!validSchedule(draft,now()))return fail("invalid");
    const claimed=encode(a,{type:"inflight",leaseId:lease.txn,startedAt:now()});
    if(!(await journal.cas(row,claimed)))return fail("stale");
    let sent=false;
    let outcome:Resp<Readback>;
    try{
      outcome=await withClient(lease,fetcher,async(call,didSend,member)=>{
        if(draft.operation==="reschedule"){
          const listed=await member(draft.taskId);
          if(!listed||listed!==before?.taskListId)return fail("stale");
          const latest=await call("get_task",{taskId:draft.taskId});
          if(!latest||!ordinary(latest)||!before||!sameVersion(before,latest))return fail("stale");
        }
        if(!(await current())||!checkLease(a,lease,now()))return fail("stale");
        const scheduled={scheduledDate:draft.scheduledDate,scheduledTime:draft.scheduledTime,timeZone:draft.timeZone};
        const result=draft.operation==="create"?await call("create_task",{title:draft.title,...scheduled}):
          await call("update_task",{taskId:draft.taskId,...scheduled});
        sent=didSend();
        if(!result)return fail(sent?"unknown":"unavailable");
        if(draft.operation==="reschedule"&&result.id!==draft.taskId)return fail("unknown");
        if(!(await current())||!checkLease(a,lease,now()))return fail("unknown");
        const verified=await call("get_task",{taskId:result.id});
        if(!verified||!ordinary(verified)||verified.id!==result.id||verified.taskListId!==result.taskListId||
           verified.scheduledDate!==draft.scheduledDate||verified.scheduledTime!==draft.scheduledTime||!sameZone(verified.timeZone,draft.timeZone)||
           (draft.operation==="reschedule"&&(!before||verified.taskListId!==before.taskListId||verified.deadlineDate!==before.deadlineDate||verified.title!==before.title))||
           (draft.operation==="create"&&(verified.deadlineDate||verified.title!==draft.title)))return fail("unknown");
        return await current()?ok(asProjection(verified)):fail("unknown");
      });
    }catch{outcome=fail(sent?"unknown":"unavailable");}
    // The durable claim survives timeouts or worker crashes. A different process cannot replay
    // it, and a failed receipt blocks new writes until the owner reconciles the Google result.
    if(!(await save(a,claimed,!outcome.ok&&outcome.code==="unknown"?{type:"unknown",leaseId:lease.txn,startedAt:now()}:{type:"settled",at:now()})))return fail("unknown");
    return outcome;
  }
  return {prepare,commit,list:(lease:Grant)=>withClient(lease,fetcher,(_call,_sent,_member,list)=>list())};
}
