import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { z } from "zod";
import type { Lease } from "./broker.ts";
import { digest, grantScopes, tokenString, type Actor, type Config } from "./policy.ts";
import { googleId, writeInput, openOwnedDraft, sealOwnedDraft, type DraftSnapshot, type EventSnapshot, type WritePlan } from "./receipts.ts";
import { SERVICES } from "./services.ts";

type Code="unavailable"|"not-safe"|"stale"|"uncertain"|"disconnected";
export class WriteFailure extends Error { code:Code;constructor(code:Code){super(code);this.code=code;} }
const fail=(code:Code):never=>{throw new WriteFailure(code);};
type Invocation="get_draft"|"create_draft"|"create_event";
const allowed={calendar:["create_event"],gmail:["get_draft","create_draft"]} as const;
const day=86_400_000;
const isFuture=(start:string,end:string,now:number)=>Date.parse(start)>now && Date.parse(start)<now+366*day &&
  Date.parse(end)>Date.parse(start) && Date.parse(end)-Date.parse(start)<=day;
const evt=z.object({
  id:googleId,etag:z.string().regex(/^"[^\r\n"]{1,196}"$/).optional(),visibility:z.string(),status:z.string(),
  summary:z.string().trim().min(1).max(160),eventType:z.string().optional(),organizer:z.object({self:z.boolean()}),
  attendees:z.array(z.unknown()).max(100).default([]),attendeesOmitted:z.boolean().optional(),
  recurrence:z.array(z.unknown()).max(20).default([]),recurringEventId:z.string().optional(),
  start:z.object({dateTime:z.iso.datetime({offset:true})}),end:z.object({dateTime:z.iso.datetime({offset:true})}),
});
const draftHeaders=z.object({
  id:googleId,messageId:googleId,subject:z.string().max(160),toRecipients:z.array(z.string()).length(1),
  ccRecipients:z.array(z.string()).length(0).optional(),bccRecipients:z.array(z.string()).length(0).optional(),
  plaintextBody:z.string().max(6000),htmlBody:z.string().max(0).optional(),
});
const rawDraft=z.object({id:googleId,messageId:googleId.optional(),raw:z.string().regex(/^[A-Za-z0-9_-]{1,24000}={0,2}$/)});
const emailDraftReceipt=z.object({id:googleId});
const fieldList="id,summary,start,end,visibility,status,eventType,organizer(self),attendees(email),attendeesOmitted,recurrence,recurringEventId,etag";

function exactWriteLease(c:Config,a:Actor,l:Lease,now:number) {
  const has=grantScopes(c);
  return c.grant==="write" && c.mayPlanWrites && l.product===c.product && l.ownerId===a.id && l.expiresAt>now+8000 &&
    tokenString(l.accessToken) && l.grantedScopes.length===has.length && has.every(s=>l.grantedScopes.includes(s));
}
function checkEvent(value:unknown,id?:string){
  const parsed=evt.safeParse(value);
  if(!parsed.success)return null;
  const e=parsed.data;
  if((id&&e.id!==id)|| e.visibility!=="private" || e.status!=="confirmed" || e.organizer.self!==true ||
     (e.eventType!==undefined && e.eventType!=="DEFAULT" && e.eventType!=="default") ||
     e.attendees.length || e.attendeesOmitted || e.recurrence.length || e.recurringEventId) return null;
  return {...e,startISO:new Date(e.start.dateTime).toISOString(),endISO:new Date(e.end.dateTime).toISOString()};
}
const plain=(s:string)=>s.replace(/\r\n/g,"\n").replace(/\n$/,"");
function bounded(res:Response,bytes=262_144) {
  let seen=0;
  return res.body ? new Response(res.body.pipeThrough(new TransformStream<Uint8Array,Uint8Array>({
    transform(chunk,controller) {
      seen+=chunk.length;
      if(seen>bytes) controller.error(Error("response too large"));
      else controller.enqueue(chunk);
    },
  })),{status:res.status,statusText:res.statusText,headers:res.headers}):res;
}

export function makeProvider(c:Config,a:Actor,l:Lease,stillActive:()=>Promise<boolean>,fetcher:typeof fetch=fetch,now:()=>number=Date.now) {
  async function checkLease() {
    if(!exactWriteLease(c,a,l,now()) || !(await stillActive())) return fail("disconnected");
  }
  async function mcp<T>(operation:(call:(name:Invocation,args:Record<string,unknown>,write?:boolean)=>Promise<unknown>)=>Promise<T>) {
    await checkLease();
    const endpoint=SERVICES[c.product].endpoint,deadline=AbortSignal.timeout(10_000);
    const client=new Client({name:"vivian-workspace-reviewed-writes",version:"1"});
    let mutationForwarded=false;
    const transport=new StreamableHTTPClientTransport(new URL(endpoint),{
      requestInit:{headers:{Authorization:"Bearer "+l.accessToken},redirect:"error"},
      fetch:async(input,init)=>{
        if(String(input)!==endpoint)throw Error("unexpected MCP URL");
        // Never forward a second mutation even if a future transport attempts to resend a POST.
        if(init?.method==="POST" && typeof init.body==="string") {
          const wire=JSON.parse(init.body) as {method?:string;params?:{name?:string}};
          if(wire.method==="tools/call" && (wire.params?.name==="create_event" || wire.params?.name==="create_draft")) {
            if(mutationForwarded)throw Error("mutation already dispatched");
            mutationForwarded=true;
          }
        }
        return bounded(await fetcher(input,{...init,redirect:"error",cache:"no-store",
          signal:init?.signal?AbortSignal.any([deadline,init.signal]):deadline}));
      },
    });
    let invokedWrite=false;
    try{
      await client.connect(transport,{timeout:3300,signal:deadline});
      return await operation(async(name,args,write=false)=>{
        if(!(allowed[c.product] as readonly string[]).includes(name))return fail("not-safe");
        await checkLease();
        invokedWrite||=write;
        const result=await client.callTool({name,arguments:args},undefined,{timeout:4200,signal:deadline,resetTimeoutOnProgress:false});
        // Self mode intentionally has no interactive approval implementation. Never bypass provider denial
        // or replay a mutation when a write produces anything other than a verified receipt.
        if(result.isError || Object.hasOwn(result,"inputRequests"))return fail(invokedWrite?"uncertain":"unavailable");
        if(result.structuredContent!==null && typeof result.structuredContent==="object")return result.structuredContent;
        if(Array.isArray(result.content)&&result.content.length===1&&result.content[0]?.type==="text"&&
           typeof result.content[0].text==="string"&&result.content[0].text.length<=65_536) return JSON.parse(result.content[0].text) as unknown;
        return fail(invokedWrite?"uncertain":"unavailable");
      });
    }catch(e) {
      if(invokedWrite)return fail("uncertain");
      if(e instanceof WriteFailure)throw e;
      return fail("unavailable");
    }finally{await client.close().catch(()=>undefined);}
  }
  async function eventRequest(id:string,edit?:{source:EventSnapshot,title:string,start:string,end:string}) {
    if(c.product!=="calendar" || !googleId.safeParse(id).success)return fail("not-safe");
    await checkLease();
    const url=new URL("https://www.googleapis.com/calendar/v3/calendars/primary/events/"+encodeURIComponent(id));
    url.searchParams.set("fields",fieldList);
    if(edit) url.searchParams.set("sendUpdates","none");
    let response:Response;
    try{
      response=await fetcher(url,{method:edit?"PATCH":"GET",redirect:"error",cache:"no-store",signal:AbortSignal.timeout(7000),
        headers:{Authorization:"Bearer "+l.accessToken,...(edit?{"Content-Type":"application/json","If-Match":edit.source.etag}:{})},
        ...(edit ? {body:JSON.stringify({summary:edit.title,start:{dateTime:edit.start},end:{dateTime:edit.end}})} : {}),
      });
    }catch{return fail(edit?"uncertain":"unavailable");}
    if(response.status===412 || response.status===404 || response.status===410)return fail("stale");
    if(!response.ok)return fail(edit?"uncertain":"unavailable");
    let value:unknown;
    try{value=await bounded(response,65536).json();}catch{return fail(edit?"uncertain":"unavailable");}
    const event=checkEvent(value,id);
    return event ?? fail(edit?"uncertain":"not-safe");
  }
  async function readDraft(call:(name:Invocation,args:Record<string,unknown>,write?:boolean)=>Promise<unknown>,id:string) {
    const full=draftHeaders.safeParse(await call("get_draft",{draftId:id,messageFormat:"FULL_CONTENT"}));
    if(!full.success || full.data.id!==id)return fail("not-safe");
    const raw=rawDraft.safeParse(await call("get_draft",{draftId:id,messageFormat:"RAW"}));
    if(!raw.success||raw.data.id!==id||(raw.data.messageId!==undefined&&raw.data.messageId!==full.data.messageId))return fail("not-safe");
    const wire=Buffer.from(raw.data.raw,"base64url").toString("utf8");
    // Gmail RAW rejects attachments/non-body parts. Check for plain text locally too and reject
    // multipart, inline items, calendar invites and rich message bodies, never removing them.
    const separator=wire.search(/\r?\n\r?\n/);
    const header=wire.slice(0,separator);
    if(separator<0 || !/^content-type:\s*text\/plain(?:\s*;|\r?$)/im.test(header) ||
       /^content-disposition:/im.test(header))return fail("not-safe");
    return {snapshot:{id,messageId:full.data.messageId,bodyHash:digest(raw.data.raw)},to:full.data.toRecipients[0],
      title:full.data.subject,body:plain(full.data.plaintextBody)};
  }

  async function prepare(input:unknown):Promise<WritePlan> {
    const source=writeInput.safeParse(input);
    if(!source.success || !source.data.kind.startsWith(c.product+"-"))return fail("not-safe");
    const value=source.data;
    if(value.kind==="gmail-new" || value.kind==="calendar-new"){
      if(value.kind==="calendar-new" && !isFuture(value.start,value.end,now()))return fail("not-safe");
      return value;
    }
    if(value.kind==="calendar-edit"){
      if(!isFuture(value.start,value.end,now()))return fail("not-safe");
      const current=await eventRequest(value.target);
      if(!current.etag)return fail("not-safe");
      return {kind:value.kind,title:value.title,start:value.start,end:value.end,
        source:{id:current.id,etag:current.etag,title:current.summary,start:current.startISO,end:current.endISO}};
    }
    if(value.kind==="gmail-copy") {
      const draft=openOwnedDraft(c,a,l,value.handle);
      if(!draft)return fail("not-safe");
      await verifyOwned(draft);
      return {kind:value.kind,to:value.to,title:value.title,body:value.body,source:draft};
    }
    return fail("not-safe");
  }
  async function verifyOwned(draft:DraftSnapshot) {
    await mcp(async(call)=>{
      const proof=await readDraft(call,draft.id);
      if(proof.snapshot.messageId!==draft.messageId || proof.snapshot.bodyHash!==draft.bodyHash)return fail("stale");
    });
  }
  async function execute(plan:WritePlan){
    if(!plan.kind.startsWith(c.product+"-"))return fail("not-safe");
    if(plan.kind==="calendar-edit" || plan.kind==="calendar-new"){
      if(!isFuture(plan.start,plan.end,now()))return fail("stale");
      const event=plan.kind==="calendar-edit" ?
        await eventRequest(plan.source.id,plan):
        await mcp(async(call)=>checkEvent(await call("create_event",{
          calendarId:"primary",summary:plan.title,startTime:plan.start,endTime:plan.end,visibility:"private",allDay:false,
          notificationLevel:"NONE",addGoogleMeetUrl:false,
        },true)) ?? fail("uncertain"));
      if(event.summary!==plan.title || Date.parse(event.startISO)!==Date.parse(plan.start) ||
         Date.parse(event.endISO)!==Date.parse(plan.end))return fail("uncertain");
      return {kind:plan.kind,verified:true as const,id:event.id,title:event.summary,start:event.startISO,end:event.endISO};
    }
    if(plan.kind==="gmail-copy") await verifyOwned(plan.source);
    return mcp(async(call)=>{
      const receipt=emailDraftReceipt.safeParse(await call("create_draft",{to:[plan.to],subject:plan.title,
        body:plan.body,includeSignature:false},true));
      if(!receipt.success)return fail("uncertain");
      const result=await readDraft(call,receipt.data.id);
      if(result.to!==plan.to || result.title!==plan.title || result.body!==plain(plan.body))return fail("uncertain");
      const handle=sealOwnedDraft(c,a,l,result.snapshot);
      return {kind:plan.kind,verified:true as const,sent:false as const,title:result.title,handle,originalPreserved:plan.kind==="gmail-copy"};
    });
  }
  return {prepare,execute};
}
