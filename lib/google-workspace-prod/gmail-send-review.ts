import { z } from "zod";
import type { Lease } from "./broker.ts";
import { box, digest, opaque, unbox, validOpaque, type Actor, type Config, type OAuthMode } from "./policy.ts";
import { GMAIL_SEND_SCOPE } from "./services.ts";

const hidden=/[\x00-\x08\x0B-\x1F\x7F\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069\p{Cs}]/u;
const bodyText=z.string().min(1).max(5000).refine(s=>!!s.trim() && !hidden.test(s) && Buffer.byteLength(s,"utf8")<=8000);
const subject=z.string().trim().min(1).max(160).refine(s=>!hidden.test(s) && !/[\r\n\t]/.test(s));
export const sendMessageSchema=z.strictObject({
  to:z.email().max(254).refine(s=>/^[\x21-\x7E]+$/.test(s)),subject,body:bodyText,
});
export type SendMessage=z.infer<typeof sendMessageSchema>;
export const sendArguments=(m:SendMessage)=>({to:[m.to],subject:m.subject,body:m.body,includeSignature:false as const});
export const sendId=z.string().refine(validOpaque);
export const sendChoice=z.enum(["allow-once","deny-once"]);
export type SendChoice=z.infer<typeof sendChoice>;
export const receiptEnvelope=z.strictObject({id:sendId,receipt:z.string().min(20).max(24_576)});
const exactPayload=z.strictObject({message:sendMessageSchema,hash:sendId,expiresAt:z.number().int().positive()});
const requestState=z.string().min(1).max(4096).refine(s=>Buffer.byteLength(s,"utf8")<=4096 && !/\p{Cs}/u.test(s));
const payload=exactPayload.extend({requestState:requestState.optional()});
export type PendingPhase="review"|"google";
type DispatchPhase="starting"|"finishing";
export type Terminal="sent"|"denied"|"blocked"|"uncertain";
export type SendRow={owner_id:string;oauth_mode:OAuthMode;id:string;flow:string;receipt_hash:string;phase:PendingPhase|DispatchPhase|Terminal;deadline:number};
export type SendLedger={
  get(owner:string):Promise<SendRow|null>;
  add(row:SendRow):Promise<boolean>;
  replace(previous:SendRow, next:SendRow, liveAt?:number):Promise<boolean>;
  remove(row:SendRow):Promise<boolean>;
};

const REVIEW_MS=2*60_000;
const GOOGLE_MS=2*60_000;
const DISPATCH_MS=75_000; // Above the 60s Vercel function lifetime; an interrupted write remains uncertain.
const scopeOK=(l:Lease)=>l.grantedScopes.length===1 && l.grantedScopes[0]===GMAIL_SEND_SCOPE;
const validLease=(c:Config,a:Actor,l:Lease,now:number)=>
  c.grant==="send" && c.product==="gmail" && l.product==="gmail" && l.ownerId===a.id &&
  validOpaque(l.providerSubjectHash) && validOpaque(l.flow) && l.expiresAt>now && scopeOK(l);
const context=(c:Config,a:Actor,l:Lease,id:string,phase:PendingPhase)=>JSON.stringify(
  ["vivian-gmail-send-v1",c.mode,c.clientId,c.email,a.id,a.session,l.providerSubjectHash,l.flow,id,phase],
);
const fingerprint=(message:SendMessage)=>digest(JSON.stringify(sendArguments(message)));
const display=(c:Config,m:SendMessage)=>({from:c.email,to:m.to,subject:m.subject,body:m.body});
type ReviewProof={id:string;receipt:string;expiresAt:number;display:ReturnType<typeof display>};
const sealProof=(c:Config,a:Actor,l:Lease,id:string,phase:PendingPhase,data:z.infer<typeof payload>):ReviewProof=>{
  const receipt=box(c.key,context(c,a,l,id,phase),data);
  if(receipt.length>24_576)throw Error("send proof too large");
  return {id,receipt,expiresAt:data.expiresAt,display:display(c,data.message)};
};
const pending=(row:SendRow):boolean=>row.phase==="review"||row.phase==="google";
export function sendPublicState(row:SendRow|null,now=Date.now()) {
  if(!row || (pending(row)&&row.deadline<=now))return null;
  const running=row.phase==="starting"||row.phase==="finishing";
  // Durable uncertainty: never implicitly clear a crashed, lost, or ambiguous dispatch.
  return {id:row.id,stage:running?(row.deadline<=now?"uncertain":"busy"):row.phase};
}
export async function stageSend(c:Config,a:Actor,l:Lease,db:SendLedger,input:unknown,now=Date.now()) {
  const m=sendMessageSchema.safeParse(input);
  if(!validLease(c,a,l,now) || !m.success)return null;
  const current=await db.get(a.id);
  if(current && (!pending(current)||current.deadline>now||!(await db.remove(current))))return null;
  const id=opaque(),expiresAt=now+REVIEW_MS;
  const proof=sealProof(c,a,l,id,"review",{message:m.data,expiresAt,hash:fingerprint(m.data)});
  const row:SendRow={id,owner_id:a.id,oauth_mode:c.mode,flow:l.flow,receipt_hash:digest(proof.receipt),phase:"review",deadline:expiresAt};
  return await db.add(row)?proof:null;
}
export async function claimSend(c:Config,a:Actor,l:Lease,db:SendLedger,id:string,receipt:string,phase:PendingPhase,now=Date.now()) {
  if(!validLease(c,a,l,now) || !validOpaque(id) || receipt.length>24_576)return null;
  let value:z.infer<typeof payload>;
  try{value=payload.parse(unbox(c.key,context(c,a,l,id,phase),receipt));}catch{return null;}
  if(value.expiresAt<=now || value.expiresAt>now+(phase==="review"?REVIEW_MS:GOOGLE_MS) ||
     (value.requestState===undefined)!==(phase==="review") || fingerprint(value.message)!==value.hash)return null;
  const previous:SendRow={id,owner_id:a.id,oauth_mode:c.mode,flow:l.flow,receipt_hash:digest(receipt),phase,deadline:value.expiresAt};
  const row:SendRow={...previous,phase:phase==="review"?"starting":"finishing",deadline:now+DISPATCH_MS};
  return await db.replace(previous,row,now)?{row,value}:null;
}
export async function pauseSend(c:Config,a:Actor,l:Lease,db:SendLedger,row:SendRow,message:SendMessage,state:unknown,now=Date.now()) {
  if(row.phase!=="starting" || row.deadline<=now || !validLease(c,a,l,now))return null;
  const checked=requestState.safeParse(state);
  if(!checked.success)return null;
  const expiresAt=now+GOOGLE_MS;
  const proof=sealProof(c,a,l,row.id,"google",{message,expiresAt,hash:fingerprint(message),requestState:checked.data});
  const next:SendRow={...row,phase:"google",deadline:expiresAt,receipt_hash:digest(proof.receipt)};
  return await db.replace(row,next,now)?proof:null;
}
export async function recordSend(db:SendLedger,row:SendRow,phase:Terminal){
  return db.replace(row,{...row,phase});
}
