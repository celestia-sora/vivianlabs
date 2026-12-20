import { NextResponse } from "next/server";
import { requireAuthorizedUser } from "@/lib/auth/server";
import { rateLimit } from "@/lib/rate-limit";
import { makeBroker, WorkspaceFailure } from "@/lib/google-workspace-prod/broker";
import { config, cookieName, readCookie, sameHost, verifiedOwner } from "@/lib/google-workspace-prod/policy";
import { readWorkspace } from "@/lib/google-workspace-prod/read";
import { ORIGIN, SERVICES, productType, type Product } from "@/lib/google-workspace-prod/services";
import { workspaceStore } from "@/lib/google-workspace-prod/store";

export const runtime="nodejs";
export const dynamic="force-dynamic";
export const maxDuration=45;
type Params={params:Promise<{product:string;action:string}>};
const headers={"Cache-Control":"private, no-store, max-age=0","Referrer-Policy":"no-referrer","X-Content-Type-Options":"nosniff",
  "X-Frame-Options":"DENY","Cross-Origin-Resource-Policy":"same-origin"};
const json=(data:unknown,status=200)=>NextResponse.json(data,{status,headers});
function setCookie(response:NextResponse,product:Product,value:string,maxAge:number) {
  response.cookies.set(cookieName(product),value,{secure:true,httpOnly:true,sameSite:"lax",path:"/",maxAge});
  return response;
}
export async function POST(request:Request,context:Params) {
  const {product,action}=await context.params;
  if(!productType(product) || !["available","start","status","finish","read","disconnect"].includes(action) ||
     new URL(request.url).searchParams.size) return json({code:"not-available"},404);
  const c=config(product);
  if(!c) return json({code:"not-available"},404);
  if(!sameHost(request)) return json({code:"denied"},403);
  const auth=await requireAuthorizedUser(request);
  if(auth.denied) return auth.denied;
  const actor=verifiedOwner(c,auth.user,request.headers.get("authorization")?.match(/^Bearer ([^\s]+)$/i)?.[1]??"");
  if(!actor) return json({code:"not-available"},404);
  if(action==="available") return json({available:true});
  if(!rateLimit(request,"google-workspace:"+product+":"+actor.id+":"+action,action==="start"?5:30).allowed) {
    return json({code:"rate-limited"},429);
  }
  try{
    const broker=makeBroker(c,workspaceStore(product,c.mode));
    if(action==="start") {
      const result=await broker.start(actor);
      return setCookie(json({url:result.url}),product,result.binder,600);
    }
    if(action==="finish") {
      await broker.finish(actor,readCookie(request.headers,product));
      return setCookie(json({connected:true}),product,"",0);
    }
    if(action==="disconnect") {
      // Disconnect removes both modes for this provider, without affecting any other provider.
      await Promise.all([workspaceStore(product,"testing").remove({owner_id:actor.id}),workspaceStore(product,"personal").remove({owner_id:actor.id})]);
      return setCookie(json({connected:false}),product,"",0);
    }
    if(action==="status") return json({connected:await broker.status(actor)});
    const lease=await broker.lease(actor);
    if(!lease) return json({connected:false,code:"reconnect"},409);
    const read=await readWorkspace(actor.id,lease);
    if(!read.ok) {
      if(read.code==="reconnect") await broker.invalidate(actor,lease);
      return json({code:read.code},read.code==="reconnect"?409:503);
    }
    if(!(await broker.isCurrent(actor,lease.flow))) return json({connected:false,code:"reconnect"},409);
    return json({connected:true,items:read.items,moreAvailable:read.moreAvailable});
  }catch(e) {
    const code=e instanceof WorkspaceFailure ? e.code : "unavailable";
    return json({code},code==="busy"?429:code==="unavailable"?503:409);
  }
}
export async function GET(request:Request,context:Params) {
  const {product,action}=await context.params;
  if(!productType(product) || action!=="callback" || !sameHost(request,true)) return json({code:"not-available"},404);
  const c=config(product);
  if(!c) return json({code:"not-available"},404);
  let returned=false;
  try {
    returned=await makeBroker(c,workspaceStore(product,c.mode)).returnedFromGoogle(new URL(request.url).searchParams,readCookie(request.headers,product));
  }catch{/* Do not log OAuth callback query strings or provider messages. */}
  return NextResponse.redirect(ORIGIN+SERVICES[product].page+"?oauth="+(returned?"finish":"cancelled"),{status:303,headers});
}
