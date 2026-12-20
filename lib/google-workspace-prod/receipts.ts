import { z } from "zod";
import type { Actor, Config, OAuthMode } from "./policy.ts";
import { box, digest, opaque, unbox, validOpaque } from "./policy.ts";
import type { Lease } from "./broker.ts";
import type { Product } from "./services.ts";

export const googleId=z.string().regex(/^[A-Za-z0-9_.@-]{1,256}$/);
export const subjectLine=z.string().trim().min(1).max(160).refine(s=>!/[\r\n\u0000]/.test(s));
export const instant=z.iso.datetime();
const mail=z.strictObject({kind:z.literal("gmail-new"),to:z.email().max(254),title:subjectLine,body:z.string().trim().min(1).max(5000)});
const editMail=mail.extend({kind:z.literal("gmail-copy"),handle:z.string().min(1).max(4096)});
const newEvent=z.strictObject({kind:z.literal("calendar-new"),title:subjectLine,start:instant,end:instant});
const editEvent=newEvent.extend({kind:z.literal("calendar-edit"),target:googleId});
export const writeInput=z.discriminatedUnion("kind",[mail,editMail,newEvent,editEvent]);
export type WriteInput=z.infer<typeof writeInput>;
const snapshot=z.strictObject({id:googleId,etag:z.string().regex(/^"[^\r\n"]{1,196}"$/),title:subjectLine,start:instant,end:instant});
const draftSnapshot=z.strictObject({id:googleId,messageId:googleId,bodyHash:z.string().refine(validOpaque)});
export type EventSnapshot=z.infer<typeof snapshot>;
export type DraftSnapshot=z.infer<typeof draftSnapshot>;
export const writePlan=z.discriminatedUnion("kind",[mail,mail.extend({kind:z.literal("gmail-copy"),source:draftSnapshot}),
  newEvent,newEvent.extend({kind:z.literal("calendar-edit"),source:snapshot})]);
export type WritePlan=z.infer<typeof writePlan>;

export type ApprovalKey={owner_id:string;product:Product;oauth_mode:OAuthMode};
export type ReviewRow=ApprovalKey&{id:string;flow:string;receipt_hash:string;phase:"pending"|"running";deadline:number};
export type Ledger={
  issue(row:ReviewRow,now:number):Promise<boolean>;
  begin(row:ReviewRow,now:number):Promise<boolean>;
  finish(row:ReviewRow):Promise<void>;
  cancel(key:ApprovalKey,id:string):Promise<boolean>;
};
const payloadSchema=z.strictObject({exp:z.number().int().positive(),plan:writePlan});
const editHandleSchema=draftSnapshot;
const lifetimeMs=2*60_000;
const claimMs=75_000;
const ctx=(c:Config,a:Actor,l:Lease,id:string,kind:string)=>JSON.stringify(
  ["vivian-workspace-approval-v1",kind,c.product,c.mode,c.clientId,a.id,l.providerSubjectHash,l.flow,id],
);
export const approvalKey=(c:Config,a:Actor):ApprovalKey=>({owner_id:a.id,product:c.product,oauth_mode:c.mode});
const rowFor=(c:Config,a:Actor,l:Lease,id:string,receipt:string,deadline:number,phase:ReviewRow["phase"]):ReviewRow=>
  ({...approvalKey(c,a),id,flow:l.flow,receipt_hash:digest(receipt),phase,deadline});
export async function issueReview(c:Config,a:Actor,l:Lease,db:Ledger,plan:WritePlan,now=Date.now()) {
  if(c.grant!=="write" || l.ownerId!==a.id || l.product!==c.product || !plan.kind.startsWith(c.product+"-")) return null;
  const id=opaque(),exp=now+lifetimeMs;
  const receipt=box(c.key,ctx(c,a,l,id,"review"),{plan,exp});
  if(!(await db.issue(rowFor(c,a,l,id,receipt,exp,"pending"),now))) return null;
  const display=plan.kind.startsWith('gmail-') && 'to' in plan
    ? {kind:plan.kind,to:plan.to,title:plan.title,body:plan.body}
    : 'start' in plan ? {kind:plan.kind,title:plan.title,start:plan.start,end:plan.end} : null;
  return {id,receipt,expiresAt:exp,display};
}
export async function consumeReview(c:Config,a:Actor,l:Lease,db:Ledger,id:string,receipt:string,now=Date.now()) {
  if(c.grant!=="write" || l.ownerId!==a.id || l.product!==c.product || !validOpaque(id) || receipt.length>24_576) return null;
  let payload:z.infer<typeof payloadSchema>;
  try{payload=payloadSchema.parse(unbox(c.key,ctx(c,a,l,id,"review"),receipt));}catch{return null;}
  if(payload.exp<=now || payload.exp>now+lifetimeMs || !payload.plan.kind.startsWith(c.product+"-")) return null;
  const claim=rowFor(c,a,l,id,receipt,now+claimMs,"running");
  return await db.begin(claim,now)?{claim,plan:payload.plan,expiresAt:payload.exp}:null;
}
export function sealOwnedDraft(c:Config,a:Actor,l:Lease,draft:DraftSnapshot) {
  if(c.product!=="gmail" || c.grant!=="write" || l.ownerId!==a.id) return null;
  // Not a Google credential. This encrypted proof is useful only to the original verified owner,
  // same provider/mode/consent flow. It authorizes selecting a draft, never a mutation.
  return box(c.key,ctx(c,a,l,"owned","draft"),draft);
}
export function openOwnedDraft(c:Config,a:Actor,l:Lease,handle:string) {
  if(c.product!=="gmail" || c.grant!=="write" || l.ownerId!==a.id || handle.length>4096) return null;
  try{return editHandleSchema.parse(unbox(c.key,ctx(c,a,l,"owned","draft"),handle));}catch{return null;}
}
