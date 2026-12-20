import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { z } from "zod";
import type { Lease } from "./broker.ts";
import { tokenString } from "./policy.ts";
import { buildCalendarWindow, normalizeCalendarZone, type CalendarSelection, type CalendarWindow } from "./calendar-range.ts";
import { SERVICES } from "./services.ts";

const requests={
  calendar:{name:"list_events",arguments:{calendarId:"primary",pageSize:10}},
  gmail:{name:"search_threads",arguments:{query:"in:inbox newer_than:7d",pageSize:5,includeTrash:false,view:"THREAD_VIEW_SUMMARY"}},
} as const;
const googleId=z.string().regex(/^[A-Za-z0-9_.@-]{1,256}$/);
const timestamp=z.string().max(64).regex(/^\d{4}-\d{2}-\d{2}(?:T[0-9:.]+(?:Z|[+-][0-9:]+)?)?$/);
const title=(value:string|undefined,fallback:string)=>(value??"").replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g," ").trim().slice(0,180)||fallback;
const eventTime=z.object({date:timestamp.optional(),dateTime:timestamp.optional()});
const eventList=z.object({events:z.array(z.object({id:googleId,summary:z.string().max(1024).optional(),
    start:eventTime.optional(),end:eventTime.optional(),status:z.string().max(32).optional()})).max(requests.calendar.arguments.pageSize).optional(),
  summary:z.string().max(1024).optional(),timeZone:z.string().max(128).optional(),accessRole:z.string().max(64).optional(),
  nextPageToken:z.string().max(4096).optional()});
const threadList=z.object({threads:z.array(z.object({id:googleId,messages:z.array(z.object({
  subject:z.string().max(2048).optional(),date:z.string().max(128).optional(),
})).max(5).default([])})).max(5).default([]),nextPageToken:z.string().max(4096).optional()});
type VisibleRow={id:string;title:string;start?:string;end?:string;date?:string};
export type ReadResult={ok:true;items:VisibleRow[];moreAvailable:boolean;calendarWindow?:CalendarWindow}|{ok:false;code:"reconnect"|"unavailable"};
const fail=(code:"reconnect"|"unavailable"): ReadResult=>({ok:false,code});

export async function readWorkspace(owner:string,lease:Lease,fetcher:typeof fetch=fetch,selection?:CalendarSelection):Promise<ReadResult>{
  const product=SERVICES[lease.product];
  if(!owner || owner!==lease.ownerId || !product || lease.expiresAt<=Date.now()+8000 ||
     lease.grantedScopes.length!==1 || lease.grantedScopes[0]!==product.scope || !tokenString(lease.accessToken)) return fail("reconnect");
  const window=lease.product==="calendar"?buildCalendarWindow(selection):null;
  if(lease.product==="calendar" && !window)return fail("unavailable");
  const request=window?{name:requests.calendar.name,arguments:{...requests.calendar.arguments,
    startTime:window.startTime,endTime:window.endTime,timeZone:window.timeZone,
    orderBy:window.range==="past30"?"startTimeDesc":"startTime",
  }}:requests.gmail;
  let authRejected=false;
  const deadline=AbortSignal.timeout(8_000);
  const client=new Client({name:"vivian-workspace-read-only",version:"1"});
  const transport=new StreamableHTTPClientTransport(new URL(product.endpoint),{
    requestInit:{headers:{Authorization:"Bearer "+lease.accessToken},redirect:"error"},
    fetch:async(input,init)=>{
      if(String(input)!==product.endpoint) throw Error("unexpected endpoint");
      const result=await fetcher(input,{...init,redirect:"error",cache:"no-store",signal:init?.signal?AbortSignal.any([init.signal,deadline]):deadline});
      authRejected||=result.status===401 || result.status===403;
      if(!result.body) return result;
      // Bound the streamed JSON/SSE body too, even if Google returns no Content-Length.
      let bytes=0;
      return new Response(result.body.pipeThrough(new TransformStream<Uint8Array,Uint8Array>({
        transform(chunk,controller) {
          bytes+=chunk.byteLength;
          if(bytes>262_144) controller.error(Error("response too large")); else controller.enqueue(chunk);
        },
      })),{status:result.status,statusText:result.statusText,headers:result.headers});
    }
  });
  try{
    await client.connect(transport,{timeout:3200,signal:deadline});
    const reply=await client.callTool(request,undefined,{timeout:4200,signal:deadline,resetTimeoutOnProgress:false});
    if(reply.isError) return fail(authRejected?"reconnect":"unavailable");
    let data:unknown=reply.structuredContent;
    if(data===undefined && Array.isArray(reply.content) && reply.content.length===1) {
      const item=reply.content[0];
      if(item?.type==="text" && typeof item.text==="string" && item.text.length<=65_536) data=JSON.parse(item.text);
    }
    if(window) {
      const p=eventList.safeParse(data);
      if(!p.success)return fail("unavailable");
      const e=p.data;
      // A genuinely empty Calendar response may omit its repeated events field. Do not
      // interpret a different/invalid response shape or free-busy access as a blank calendar.
      const calendarTimeZone=normalizeCalendarZone(e.timeZone)??undefined;
      if((!e.events&&!calendarTimeZone&&!e.summary&&!e.accessRole&&!e.nextPageToken) ||
         e.accessRole==="none" || e.accessRole==="freeBusyReader")return fail("unavailable");
      return {ok:true,items:(e.events??[]).filter((item)=>item.status?.toLowerCase()!=="cancelled").map((item)=>({
        id:item.id,title:title(item.summary,"(Untitled event)"),start:item.start?.dateTime??item.start?.date,end:item.end?.dateTime??item.end?.date,
      })),moreAvailable:!!e.nextPageToken,calendarWindow:{...window,calendarTimeZone}};
    }
    const p=threadList.safeParse(data);
    if(!p.success) return fail("unavailable");
    return {ok:true,items:p.data.threads.map(({id,messages})=>({id,title:title(messages[0]?.subject,"(No subject)"),
      date:timestamp.safeParse(messages[0]?.date).data})),moreAvailable:!!p.data.nextPageToken};
  }catch{return fail(authRejected?"reconnect":"unavailable");}
  finally{await client.close().catch(()=>undefined);}
}
