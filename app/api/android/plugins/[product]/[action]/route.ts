import { requireAuthorizedUser } from "@/lib/auth/server";
import { rateLimit } from "@/lib/rate-limit";
import { config as tasksConfig, owner as tasksOwner } from "@/lib/google-tasks/policy";
import { broker as tasksBroker, Failure as TasksFailure } from "@/lib/google-tasks/broker";
import { taskStore } from "@/lib/google-tasks/store";
import { readAuthorizedDefaultTasks } from "@/lib/google-tasks/read";
import { config as workspaceConfig, verifiedOwner } from "@/lib/google-workspace-prod/policy";
import { makeBroker, WorkspaceFailure } from "@/lib/google-workspace-prod/broker";
import { workspaceStore } from "@/lib/google-workspace-prod/store";
import { readCalendarSelection } from "@/lib/google-workspace-prod/calendar-range";
import { readWorkspace } from "@/lib/google-workspace-prod/read";
import { ORIGIN } from "@/lib/google-workspace-prod/services";

export const runtime="nodejs";
export const dynamic="force-dynamic";
export const maxDuration=60;
type Params={params:Promise<{product:string;action:string}>};
const headers={"Cache-Control":"private, no-store, max-age=0","Vary":"Authorization","Referrer-Policy":"no-referrer",
  "X-Content-Type-Options":"nosniff","Cross-Origin-Resource-Policy":"same-origin","X-Frame-Options":"DENY"};
const json=(data:unknown,status=200)=>Response.json(data,{status,headers});
const hidden=()=>json({code:"not-available"},404);
const reconnect=()=>json({connected:false,code:"reconnect"},409);
const limited=()=>json({code:"rate-limited"},429);

export async function POST(request:Request,{params}:Params) {
  const {product,action}=await params;
  if((product!=="tasks" && product!=="calendar" && product!=="gmail") || (action!=="status" && action!=="read")) return hidden();
  const url=new URL(request.url);
  if(request.method!=="POST" || url.origin!==ORIGIN || request.headers.get("host")!==new URL(ORIGIN).host ||
    url.pathname!=="/api/android/plugins/"+product+"/"+action || url.search || url.hash ||
    request.headers.has("origin") || request.headers.has("sec-fetch-site") ||
    request.headers.has("cookie")) return hidden();
  const token=request.headers.get("authorization")?.match(/^Bearer (?!dev-bypass$)([^\s]{8,4096})$/i)?.[1];
  if(!token)return json({code:"AUTH_REQUIRED"},401);
  if(process.env.NODE_ENV!=="production" || process.env.VERCEL_ENV!=="production" ||
    process.env.DEV_BYPASS_LOGIN==="true" || process.env.NEXT_PUBLIC_DEV_BYPASS_LOGIN==="true")return hidden();
  const auth=await requireAuthorizedUser(request);
  if(auth.denied)return json({code:auth.denied.status===401?"AUTH_REQUIRED":auth.denied.status===503?"unavailable":"not-available"},
    auth.denied.status===401||auth.denied.status===503?auth.denied.status:404);
  if(!auth.user.email_confirmed_at || !Number.isFinite(Date.parse(auth.user.email_confirmed_at)))return hidden();
  // Only the Calendar read endpoint takes a bounded, existing range/time-zone body.
  const unexpectedBody=(action==="status" || product!=="calendar") && request.body && request.headers.get("content-length")!=="0";
  try {
    if(product==="tasks"){
      const c=tasksConfig(), actor=c?tasksOwner(c,auth.user,token):null;
      if(!c || !actor)return hidden();
      if(unexpectedBody)return json({code:"invalid-input"},400);
      if(!rateLimit(request,"google-tasks:"+action+":"+actor.id,45).allowed)return limited();
      const b=tasksBroker(c,taskStore());
      if(action==="status")return json({connected:await b.status(actor)});
      let lease=await b.lease(actor);
      if(!lease)return reconnect();
      if(!await b.current(actor,lease.txn))return json({code:"retry"},503);
      let read=await readAuthorizedDefaultTasks(actor.id,lease);
      if(!read.ok && read.reason==="reconnect" && !lease.renewed){
        if(!await b.current(actor,lease.txn))return json({code:"retry"},503);
        lease=await b.lease(actor,lease.txn);
        if(!lease)return reconnect();
        read=await readAuthorizedDefaultTasks(actor.id,lease);
      }
      if(!read.ok)return read.reason==="reconnect"?reconnect():json({code:"unavailable"},503);
      if(!await b.current(actor,lease.txn))return reconnect();
      return json({connected:true,tasks:read.tasks,moreAvailable:read.moreAvailable});
    }
    const c=workspaceConfig(product),actor=c?verifiedOwner(c,auth.user,token):null;
    if(!c||!actor)return hidden();
    if(unexpectedBody)return json({code:"invalid-input"},400);
    if(!rateLimit(request,"google-workspace:"+product+":"+actor.id+":"+action,30).allowed)return limited();
    const b=makeBroker(c,workspaceStore(product,c.mode));
    if(action==="status")return json({connected:await b.status(actor),...(product==="calendar"?{calendarRange:true}:{})});
    const selection=product==="calendar"?await readCalendarSelection(request):undefined;
    if(selection===null)return json({code:"invalid-range"},400);
    const lease=await b.lease(actor);
    if(!lease)return reconnect();
    const read=await readWorkspace(actor.id,lease,undefined,selection);
    if(!read.ok){
      if(read.code==="reconnect"){await b.invalidate(actor,lease);return reconnect();}
      return json({code:"unavailable"},503);
    }
    if(!await b.isCurrent(actor,lease.flow))return reconnect();
    return json({connected:true,items:read.items,moreAvailable:read.moreAvailable,
      ...(read.calendarWindow?{calendarWindow:read.calendarWindow}:{})});
  } catch(e) {
    const code=e instanceof WorkspaceFailure||e instanceof TasksFailure?e.code:"unavailable";
    if(code==="busy")return limited();
    if(["expired","scope","account","consent","reconnect"].includes(code))return reconnect();
    return json({code:"unavailable"},503);
  }
}
