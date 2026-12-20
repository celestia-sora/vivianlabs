import "server-only";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import type { ApprovalKey, Ledger, ReviewRow } from "./receipts";

const TABLE="vivian_google_workspace_approvals";
const key=(x:ApprovalKey)=>({owner_id:x.owner_id,product:x.product,oauth_mode:x.oauth_mode});
const binding=(x:ReviewRow)=>({...key(x),id:x.id,flow:x.flow,receipt_hash:x.receipt_hash});
export function approvalStore():Ledger {
  const db=getSupabaseAdmin(AbortSignal.timeout(22_000));
  return {
    async issue(row,now) {
      const clear=await db.from(TABLE).delete().match(key(row)).lte("deadline",now);
      if(clear.error) throw Error("workspace approval store");
      const {error}=await db.from(TABLE).insert(row);
      if(error?.code==="23505") return false;
      if(error) throw Error("workspace approval store");
      return true;
    },
    async begin(row,now) {
      const {error,data}=await db.from(TABLE).update({phase:"running",deadline:row.deadline})
        .match({...binding(row),phase:"pending"}).gt("deadline",now).select("id").maybeSingle();
      if(error) throw Error("workspace approval store");
      return !!data;
    },
    async finish(row) {
      const {error}=await db.from(TABLE).delete().match({...binding(row),phase:"running"});
      if(error) throw Error("workspace approval store");
    },
    async cancel(k,id) {
      const {error,data}=await db.from(TABLE).delete().match({...key(k),id,phase:"pending"}).select("id").maybeSingle();
      if(error) throw Error("workspace approval store");
      return !!data;
    },
  };
}
