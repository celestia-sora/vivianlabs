import "server-only";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import type { Row, Store } from "./broker";
import type { Product } from "./services";
import type { OAuthMode, GrantKind } from "./policy";

const tableName = { calendar:"vivian_google_calendar_owner", gmail:"vivian_google_gmail_owner" } as const;
const columns = "owner_id,flow,version,state_hash,browser_hash,session_hash,phase,deadline,sealed";
export function workspaceStore(product:Product,mode:OAuthMode,grant:GrantKind="read"):Store {
  const db=getSupabaseAdmin(AbortSignal.timeout(27_000));
  const table=tableName[product];
  return {
    async putInitial(row) {
      const {error}=await db.from(table).upsert({...row,oauth_mode:mode,grant_kind:grant},{onConflict:"owner_id,oauth_mode,grant_kind"});
      if(error) throw Error("workspace store");
    },
    async find(filter) {
      if(!filter.owner_id && (!filter.state_hash || !filter.browser_hash || filter.phase!=="pending")) throw Error("invalid workspace lookup");
      const {data,error}=await db.from(table).select(columns).match({...filter,oauth_mode:mode,grant_kind:grant}).maybeSingle();
      if(error) throw Error("workspace store");
      return data as Row|null;
    },
    async swap(prev,next) {
      if(prev.owner_id!==next.owner_id || prev.flow!==next.flow || prev.version===next.version) throw Error("invalid transition");
      const {data,error}=await db.from(table).update(next)
        .match({owner_id:prev.owner_id,flow:prev.flow,version:prev.version,phase:prev.phase,oauth_mode:mode,grant_kind:grant}).select("version").maybeSingle();
      if(error) throw Error("workspace store");
      return !!data;
    },
    async remove(filter) {
      if(!filter.owner_id) throw Error("invalid workspace delete");
      const {error}=await db.from(table).delete().match({...filter,oauth_mode:mode,grant_kind:grant});
      if(error) throw Error("workspace store");
    },
  };
}
