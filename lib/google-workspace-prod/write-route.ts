import { z } from "zod";
import { approvalStore } from "./approval-store";
import { makeBroker, WorkspaceFailure } from "./broker";
import { cookieName, readCookie, validOpaque, type Actor, type Config } from "./policy";
import { approvalKey, consumeReview, issueReview } from "./receipts";
import { workspaceStore } from "./store";
import { makeProvider, WriteFailure } from "./write-provider";
import type { NextResponse } from "next/server";

export const writeActions=["write-status","write-start","write-finish","write-disconnect","write-review","write-confirm","write-cancel"] as const;
export type WriteAction=typeof writeActions[number];
export function isWriteAction(v:string):v is WriteAction {
  return (writeActions as readonly string[]).includes(v);
}
type Reply=(body:unknown,status?:number)=>NextResponse;
const idSchema=z.string().refine(validOpaque);
const envelope=z.strictObject({id:idSchema,receipt:z.string().min(20).max(24_576)});
const cancellation=z.strictObject({id:idSchema});
export async function smallBody(request:Request):Promise<unknown> {
  if(!request.body || request.headers.get("content-type")?.split(";")[0]!=="application/json" ||
     Number(request.headers.get("content-length"))>28_672)return undefined;
  const reader=request.body.getReader(),decoder=new TextDecoder();let bytes=0;let body="";
  try{
    for(;;){
      const next=await reader.read();if(next.done)break;
      bytes+=next.value.length;
      if(bytes>28_672){await reader.cancel();return undefined;}
      body+=decoder.decode(next.value,{stream:true});
    }
    return JSON.parse(body+decoder.decode()) as unknown;
  }catch{return undefined;}
}

export async function writeRoute(c:Config,a:Actor,action:WriteAction,request:Request,reply:Reply) {
  const broker=makeBroker(c,workspaceStore(c.product,c.mode,"write"));
  const set=(r:NextResponse,value:string,maxAge:number)=>{
    r.cookies.set(cookieName(c.product,"write"),value,{secure:true,httpOnly:true,sameSite:"lax",path:"/",maxAge});return r;
  };
  try{
    if(action==="write-status")return reply({available:true,connected:await broker.status(a)});
    if(action==="write-start"){
      const {binder,url}=await broker.start(a);return set(reply({url}),binder,600);
    }
    if(action==="write-finish"){
      await broker.finish(a,readCookie(request.headers,c.product,"write"));return set(reply({connected:true}),"",0);
    }
    if(action==="write-disconnect") {
      await Promise.all([workspaceStore(c.product,"testing","write").remove({owner_id:a.id}),
        workspaceStore(c.product,"personal","write").remove({owner_id:a.id})]);
      return set(reply({connected:false}),"",0);
    }
    const db=approvalStore();
    const input=await smallBody(request);
    if(action==="write-cancel"){
      const parsed=cancellation.safeParse(input);
      return parsed.success?reply({cancelled:await db.cancel(approvalKey(c,a),parsed.data.id)}):reply({code:"not-safe"},400);
    }

    const lease=await broker.lease(a);
    if(!lease)return reply({code:"disconnected"},409);
    const stillConnected=()=>broker.isCurrent(a,lease.flow);
    if(action==="write-review"){
      const provider=makeProvider(c,a,lease,stillConnected);
      const plan=await provider.prepare(input);
      if(!(await stillConnected()))return reply({code:"disconnected"},409);
      const receipt=await issueReview(c,a,lease,db,plan);
      return receipt?reply(receipt):reply({code:"pending-review"},409);
    }
    const parsed=envelope.safeParse(input);
    if(!parsed.success)return reply({code:"not-safe"},400);
    const review=await consumeReview(c,a,lease,db,parsed.data.id,parsed.data.receipt);
    if(!review)return reply({code:"expired-review"},409);
    try{
      const provider=makeProvider(c,a,lease,async()=>Date.now()<review.expiresAt && await stillConnected());
      const result=await provider.execute(review.plan);
      return reply(result);
    }finally{
      // If cleanup briefly fails, the claim remains consumed and blocks repeats until its deadline.
      await db.finish(review.claim).catch(()=>undefined);
    }
  }catch(e){
    const code=e instanceof WriteFailure || e instanceof WorkspaceFailure ? e.code : "unavailable";
    return reply({code},code==="unavailable"?503:code==="busy"?429:409);
  }
}
