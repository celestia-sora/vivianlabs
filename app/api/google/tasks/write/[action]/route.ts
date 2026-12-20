import { NextResponse } from "next/server";
import { requireAuthorizedUser } from "@/lib/auth/server";
import { rateLimit } from "@/lib/rate-limit";
import { broker, Failure } from "@/lib/google-tasks/broker";
import { config, owner, safeRequest } from "@/lib/google-tasks/policy";
import { taskStore } from "@/lib/google-tasks/store";
import { writeCookie,writeEnabled,writeMode,writeOAuth,WRITE_COOKIE } from "@/lib/google-tasks/write-auth";
import { writeWorkflow } from "@/lib/google-tasks/write-workflow";
import { writeJournal } from "@/lib/google-tasks/write-store";

export const runtime="nodejs";
export const dynamic="force-dynamic";
export const maxDuration=30;
const headers={"Cache-Control":"private, no-store, max-age=0","Referrer-Policy":"no-referrer","X-Content-Type-Options":"nosniff"};
const json=(data:unknown,status=200)=>NextResponse.json(data,{status,headers});
type Ctx={params:Promise<{action:string}>};
const actions=new Set(["status","start","finish","disconnect","read","prepare","commit"]);
const setCookie=(r:NextResponse,value:string,age:number)=>r.cookies.set(WRITE_COOKIE,value,{secure:true,httpOnly:true,sameSite:"lax",path:"/",maxAge:age});
async function smallJson(req:Request) {
  if(req.headers.get("content-type")!=="application/json"||!req.body)return undefined;
  const reader=req.body.getReader(), dec=new TextDecoder("utf-8",{fatal:true});
  let size=0,txt="";
  try {
    while(true) {
      const {value,done}=await reader.read();
      if(done)return JSON.parse(txt+dec.decode());
      size+=value.byteLength;
      if(size>2048){await reader.cancel();return undefined;}
      txt+=dec.decode(value,{stream:true});
    }
  } catch{return undefined;}
  finally{reader.releaseLock();}
}
export async function POST(req:Request,ctx:Ctx){
  const c=config(),{action}=await ctx.params;
  if(!c||!writeEnabled()||!writeMode(c)||!actions.has(action))return json({code:"NOT_AVAILABLE"},404);
  if(!safeRequest(req)||new URL(req.url).searchParams.size)return json({code:"DENIED"},403);
  const auth=await requireAuthorizedUser(req);
  if(auth.denied)return auth.denied;
  const a=owner(c,auth.user,req.headers.get("authorization")?.match(/^Bearer ([^\s]+)$/i)?.[1]??"");
  if(!a)return json({code:"NOT_AVAILABLE"},404);
  if(!rateLimit(req,"google-tasks-write:"+action+":"+a.id,action==="start"?5:24).allowed)return json({code:"RATE_LIMITED"},429);
  try {
    const store=taskStore(), grant=writeOAuth(c,store);
    if(action==="start"){
      const s=await grant.start(a,await broker(c,store).lease(a)), r=json({url:s.url});
      setCookie(r,s.binder,600);return r;
    }
    if(action==="finish"){
      await grant.finish(a,writeCookie(req));
      const r=json({connected:true});setCookie(r,"",0);return r;
    }
    if(action==="disconnect"){
      await grant.disconnect(a);
      const r=json({connected:false});setCookie(r,"",0);return r;
    }
    if(action==="status")return json({connected:await grant.status(a)});
    const lease=await grant.lease(a);
    if(!lease)return json({ok:false,code:"read-only"},403);
    const current=async()=>writeEnabled()&&await grant.current(a,lease.txn);
    const workflow=writeWorkflow(c,writeJournal());
    if(action==="read"){
      const rows=await workflow.list(lease);
      if(!rows||!(await current()))return json({code:"unavailable"},503);
      return json({connected:true,tasks:rows.map(({id,title,scheduledDate,scheduledTime,timeZone,deadlineDate})=>
        ({id,title:title?.trim().slice(0,200)||"(Untitled)",scheduledDate,scheduledTime,timeZone,dueDate:deadlineDate}))});
    }
    if(action!=="prepare"&&action!=="commit")return json({code:"NOT_AVAILABLE"},404);
    const body=await smallJson(req);if(body===undefined)return json({ok:false,code:"invalid"},400);
    const r=await workflow[action](a,lease,body,current);
    return json(r.ok&&action==="prepare"?{...r,account:c.email}:r,r.ok?200:409);
  } catch(e) {return json({code:e instanceof Failure?e.code:"unavailable"},e instanceof Failure&&["expired","scope","account","consent","reconnect","connect-read-first"].includes(e.code)?409:503);}
}
