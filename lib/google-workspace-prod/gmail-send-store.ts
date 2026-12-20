import "server-only";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import type { SendLedger, SendRow } from "./gmail-send-review";
const table="vivian_google_gmail_send_approvals";
export function gmailSendStore():SendLedger {
  const db=getSupabaseAdmin(AbortSignal.timeout(23_000));
  return {
    async get(owner_id){
      const {data,error}=await db.from(table).select("*").eq("owner_id",owner_id).maybeSingle();
      if(error)throw Error("Gmail send ledger");
      return data as SendRow|null;
    },
    async add(row){
      const {error}=await db.from(table).insert(row);
      if(error?.code==="23505")return false;
      if(error)throw Error("Gmail send ledger");
      return true;
    },
    async replace(previous,next,liveAt){
      if(previous.owner_id!==next.owner_id || previous.oauth_mode!==next.oauth_mode ||
         previous.id!==next.id || previous.flow!==next.flow)throw Error("invalid send claim");
      const patch={receipt_hash:next.receipt_hash,phase:next.phase,deadline:next.deadline};
      let query=db.from(table).update(patch).match(previous);
      if(liveAt!==undefined)query=query.gt("deadline",liveAt);
      const {error,data}=await query.select("id").maybeSingle();
      if(error)throw Error("Gmail send ledger");
      return !!data;
    },
    async remove(row){
      const {error,data}=await db.from(table).delete().match(row).select("id").maybeSingle();
      if(error)throw Error("Gmail send ledger");
      return !!data;
    },
  };
}
