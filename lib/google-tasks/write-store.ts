import "server-only";
import {getSupabaseAdmin} from "@/lib/supabase-admin";
import type {Journal,RecordRow} from "./write-workflow";

export function writeJournal():Journal {
  const db=getSupabaseAdmin(AbortSignal.timeout(22_000));
  const table="vivian_google_tasks_pilot";
  return {
    async find(owner_id) {
      const {data,error}=await db.from(table).select("*").match({owner_id,phase:"lease"}).maybeSingle();
      if(error)throw new Error("journal");
      return data as RecordRow|null;
    },
    async insert(row) {
      const {error}=await db.from(table).insert(row);
      if(error?.code==="23505")return false;
      if(error)throw new Error("journal");
      return true;
    },
    async cas(before,after) {
      const {txn,session_hash,browser_hash,phase,expires_at,box}=after;
      const {data,error}=await db.from(table).update({txn,session_hash,browser_hash,phase,expires_at,box})
        .match({owner_id:before.owner_id,txn:before.txn,phase:before.phase,box:before.box}).select("txn").maybeSingle();
      if(error)throw new Error("journal");
      return !!data;
    },
  };
}
