import type { NextResponse } from "next/server";
import { z } from "zod";
import { makeBroker, WorkspaceFailure } from "./broker";
import { callGmailSend } from "./gmail-send-mcp";
import { claimSend, pauseSend, receiptEnvelope, recordSend, sendChoice, sendId,
  sendMessageSchema, sendPublicState, stageSend } from "./gmail-send-review";
import { gmailSendStore } from "./gmail-send-store";
import { cookieName, readCookie, type Actor, type Config } from "./policy";
import { workspaceStore } from "./store";
import { smallBody } from "./write-route";

const actions=["send-status","send-start","send-finish","send-disconnect","send-review","send-confirm","send-decision","send-clear"] as const;
type SendAction=typeof actions[number];
export const isSendAction=(a:string):a is SendAction=>(actions as readonly string[]).includes(a);
type Reply=(data:unknown,status?:number)=>NextResponse;
const pendingDecision=receiptEnvelope.extend({decision:sendChoice});
const cleanup=z.strictObject({id:sendId,action:z.enum(["discard","new-email","checked-sent"])});

export async function gmailSendRoute(c:Config,a:Actor,action:SendAction,request:Request,reply:Reply) {
  if(c.product!=="gmail" || c.grant!=="send")return reply({code:"not-available"},404);
  const broker=makeBroker(c,workspaceStore("gmail",c.mode,"send"));
  const set=(r:NextResponse,value:string,maxAge:number)=>{
    r.cookies.set(cookieName("gmail","send"),value,{secure:true,httpOnly:true,sameSite:"lax",path:"/",maxAge});return r;
  };
  try{
    if(action==="send-start"){
      const {binder,url}=await broker.start(a);return set(reply({url}),binder,600);
    }
    if(action==="send-finish"){
      await broker.finish(a,readCookie(request.headers,"gmail","send"));return set(reply({connected:true}),"",0);
    }
    if(action==="send-disconnect"){
      await Promise.all((["testing","personal"] as const).map(mode=>workspaceStore("gmail",mode,"send").remove({owner_id:a.id})));
      // Preserve previous outcome; disconnect is not a way to clear an uncertain send.
      const current=await gmailSendStore().get(a.id);
      return set(reply({connected:false,previous:sendPublicState(current)}),"",0);
    }
    const db=gmailSendStore();
    if(action==="send-status"){
      const [connected,current]=await Promise.all([broker.status(a),db.get(a.id)]);
      return reply({connected,previous:sendPublicState(current)});
    }
    const body=await smallBody(request);
    if(action==="send-clear"){
      const cmd=cleanup.safeParse(body);
      if(!cmd.success)return reply({code:"invalid-input"},400);
      const row=await db.get(a.id),old=sendPublicState(row);
      const step=row?.phase;
      if(!row || row.id!==cmd.data.id)return reply({code:"expired-review"},409);
      const allowed=cmd.data.action==="discard" ? step==="review"||step==="google" :
        cmd.data.action==="checked-sent" ? old?.stage==="uncertain" : step==="sent"||step==="denied"||step==="blocked";
      return allowed && await db.remove(row)?reply({cleared:true}):reply({code:"locked"},409);
    }
    if(!(action==="send-review"?sendMessageSchema:action==="send-confirm"?receiptEnvelope:pendingDecision).safeParse(body).success)
      return reply({code:"invalid-input"},400);
    const lease=await broker.lease(a);
    if(!lease)return reply({code:"reconnect"},409);
    if(action==="send-review"){
      const proof=await stageSend(c,a,lease,db,body);
      return proof?reply({stage:"review",...proof}):reply({code:"locked"},409);
    }
    const envelope=receiptEnvelope.loose().parse(body);
    const proof=await claimSend(c,a,lease,db,envelope.id,envelope.receipt,action==="send-confirm"?"review":"google");
    if(!proof)return reply({code:"expired-review"},409);
    try{
      const {row,value}=proof;
      if(!(await broker.isCurrent(a,lease.flow)) || Date.now()>=value.expiresAt){
        if(!(await recordSend(db,row,"blocked")))return reply({code:"uncertain"},409);
        return reply({stage:"blocked",id:row.id,code:"expired-review"});
      }
      const step=action==="send-confirm"?undefined:{requestState:value.requestState!,choice:pendingDecision.parse(body).decision};
      const result=await callGmailSend(lease,value.message,step);
      if(result.stage==="google"){
        const next=await pauseSend(c,a,lease,db,row,value.message,result.requestState);
        if(next){
          const {allowLabel,denyLabel,message,title}=result;
          return reply({stage:"google",...next,form:{allowLabel,denyLabel,message,title}});
        }
        if(!(await recordSend(db,row,"blocked")))return reply({code:"uncertain"},409);
        return reply({stage:"blocked",id:row.id});
      }
      if(!(await recordSend(db,row,result.stage)))return reply({code:"uncertain"},409);
      return reply({...result,id:row.id});
    }catch{
      // Do not relaunch a claimed operation. Even if the response is lost, the ledger
      // stays locked until its known outcome or until the owner explicitly checks Sent.
      await recordSend(db,proof.row,"uncertain").catch(()=>undefined);
      return reply({stage:"uncertain",id:proof.row.id});
    }
  }catch(e){
    const code=e instanceof WorkspaceFailure ? e.code : "unavailable";
    return reply({code},code==="unavailable"?503:code==="busy"?429:409);
  }
}
