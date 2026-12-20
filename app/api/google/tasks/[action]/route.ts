import { NextResponse } from "next/server";
import { requireAuthorizedUser } from "@/lib/auth/server";
import { rateLimit } from "@/lib/rate-limit";
import { broker, Failure } from "@/lib/google-tasks/broker";
import { config, COOKIE, cookie, owner, ORIGIN, PAGE, safeRequest } from "@/lib/google-tasks/policy";
import { writeCookie,writeEnabled,writeOAuth,WRITE_PAGE } from "@/lib/google-tasks/write-auth";
import { taskStore } from "@/lib/google-tasks/store";
import { readAuthorizedDefaultTasks } from "@/lib/google-tasks/read";
export const runtime="nodejs";
export const dynamic="force-dynamic";
export const maxDuration=30;
const headers={"Cache-Control":"private, no-store, max-age=0","Referrer-Policy":"no-referrer","X-Content-Type-Options":"nosniff"};
const json=(data:unknown,status=200)=>NextResponse.json(data,{status,headers});
type Ctx={params:Promise<{action:string}>};
const setCookie=(r:NextResponse,value:string,age:number)=>r.cookies.set(COOKIE,value,{secure:true,httpOnly:true,sameSite:"lax",path:"/",maxAge:age});
export async function POST(req:Request,ctx:Ctx){
  const c=config(), {action}=await ctx.params;
  if(!c || !["available","status","start","finish","read","disconnect"].includes(action)) return json({code:"NOT_AVAILABLE"},404);
  if(!safeRequest(req)) return json({code:"DENIED"},403);
  const auth=await requireAuthorizedUser(req);
  if(auth.denied) return auth.denied;
  const a=owner(c,auth.user,req.headers.get("authorization")?.match(/^Bearer ([^\s]+)$/i)?.[1] ?? "");
  if(!a) return json({code:"NOT_AVAILABLE"},404);
  if(action==="available") return json({available:true});
  if(!rateLimit(req,"google-tasks:"+action+":"+a.id,action==="start"?6:45).allowed) return json({code:"RATE_LIMITED"},429);
  try {
    const store=taskStore(), b=broker(c,store);
    if(action==="start") {
      const s=await b.start(a); const r=json({url:s.url}); setCookie(r,s.binder,600); return r;
    }
    if(action==="finish") {
      await b.finish(a,cookie(req)); const r=json({connected:true}); setCookie(r,"",0); return r;
    }
    if(action==="disconnect") {
      await writeOAuth(c,store).disconnect(a); await b.disconnect(a); const r=json({connected:false}); setCookie(r,"",0); return r;
    }
    if(action==="status") return json({connected:await b.status(a)});
    let l=await b.lease(a);
    if(!l) return json({code:"reconnect"},409);
    if(!await b.current(a,l.txn)) return json({code:"retry"},503);
    let result=await readAuthorizedDefaultTasks(a.id,l);
    if(!result.ok && result.reason==="reconnect" && !l.renewed) {
      // One retry only if a cached ACCESS token was rejected. Never loop refreshes.
      if(!await b.current(a,l.txn)) return json({code:"retry"},503);
      l=await b.lease(a,l.txn);
      if(!l) return json({code:"reconnect"},409);
      if(!await b.current(a,l.txn)) return json({code:"retry"},503);
      result=await readAuthorizedDefaultTasks(a.id,l);
    }
    if(!result.ok) return json({code:"unavailable"},503);
    if(!await b.current(a,l.txn)) return json({code:"retry"},503);
    return json({connected:true,tasks:result.tasks,moreAvailable:result.moreAvailable});
  } catch(e) {
    const code=e instanceof Failure?e.code:"unavailable";
    return json({code},["expired","scope","account","consent","reconnect"].includes(code)?409:503);
  }
}
export async function GET(req:Request,ctx:Ctx) {
  const c=config();
  if(!c || (await ctx.params).action!=="callback" || !safeRequest(req,true)) return json({code:"NOT_AVAILABLE"},404);
  const binder=writeEnabled()?writeCookie(req):"";
  if(binder) {
    try {
      const returned=await writeOAuth(c,taskStore()).returned(new URL(req.url).searchParams,binder);
      if(returned!==null)return NextResponse.redirect(ORIGIN+WRITE_PAGE+"?oauth="+(returned?"finish":"cancelled"),{status:303,headers});
    } catch { return NextResponse.redirect(ORIGIN+WRITE_PAGE+"?oauth=cancelled",{status:303,headers}); }
  }
  let ok=false;
  try { ok=await broker(c,taskStore()).returned(new URL(req.url).searchParams,cookie(req)); } catch { /* Never log provider URLs or token data */ }
  return NextResponse.redirect(ORIGIN+PAGE+"?oauth="+(ok?"finish":"cancelled"),{status:303,headers});
}
