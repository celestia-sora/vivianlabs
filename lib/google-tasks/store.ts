import "server-only";
import {getSupabaseAdmin} from "@/lib/supabase-admin";
import type {Row, Store} from "./broker";
const TABLE="vivian_google_tasks_pilot";
export function taskStore(): Store {
  const db=getSupabaseAdmin(AbortSignal.timeout(22_000));
  return {
    async put(r) { const {error}=await db.from(TABLE).upsert(r,{onConflict:"owner_id"}); if(error) throw new Error("store"); },
    async find(filter) {const {data,error}=await db.from(TABLE).select("*").match(filter).maybeSingle(); if(error)throw new Error("store"); return data as Row|null;},
    async advance(r,next) {
      const {data,error}=await db.from(TABLE).update({txn:next.txn,phase:next.phase,box:next.box,expires_at:next.expires_at})
        .match({owner_id:r.owner_id,txn:r.txn,phase:r.phase}).gt("expires_at",new Date().toISOString()).select("txn").maybeSingle();
      if(error) throw new Error("store"); return !!data;
    },
    async remove(filter) {if(!Object.keys(filter).length) throw new Error("filter"); const {error}=await db.from(TABLE).delete().match(filter); if(error)throw new Error("store");}
  };
}
