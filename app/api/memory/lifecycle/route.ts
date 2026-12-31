import { requireAuthorizedUser } from "@/lib/auth/server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { followup } from "@/lib/followup";
import { isSecretLike } from "@/lib/memory-v2";
import { rateLimit, rateLimitedResponse } from "@/lib/rate-limit";

const json = (value: unknown, status = 200) => Response.json(value, {status, headers: {"Cache-Control":"private, no-store"}});

export async function POST(request: Request) {
  const { user, denied } = await requireAuthorizedUser(request);
  if (denied) return denied;
  if (process.env.MEMORY_LIFECYCLE !== "1") return json({ enabled:false }, 503);
  const quota = rateLimit(request, "memory-lifecycle:"+user.id, 30);
  if (!quota.allowed) return rateLimitedResponse(quota.retryAfter);
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== "object") return json({},400);
  const owner = user.id;
  try {
    const db = getSupabaseAdmin(AbortSignal.timeout(12000));
    if (body.action === "open") {
      const state = await db.from("companion_state").select("followup_days,followup_at").eq("user_key",owner).maybeSingle();
      if (state.error) throw state.error;
      const days = state.data?.followup_days ?? 1;
      const undo = await db.from("memory_undo").select("expires_at").eq("user_key",owner).gt("expires_at",new Date().toISOString()).maybeSingle();
      const settings = { days, undo: Boolean(undo.data) };
      if (!days || !state.data || (state.data.followup_at && Date.parse(state.data.followup_at)+days*86400000>Date.now())) return json(settings);
      const { data, error } = await db.from("messages").select("id,content,created_at,conversations!inner(user_key)")
        .eq("conversations.user_key",owner).eq("role","user").gt("created_at",new Date(Date.now()-9*86400000).toISOString())
        .order("created_at",{ascending:false}).limit(80);
      if (error) throw error;
      const candidate = followup((data??[]).filter(row=>!isSecretLike(row.content)),body.zone || "UTC");
      if (!candidate) return json(settings);
      const claim = await db.rpc("vivian_followup",{p_owner:owner,p_id:candidate.id,p_after:candidate.after});
      return json({...settings, greeting:claim.data ? candidate : null});
    }
    if (body.action === "frequency" && [0,1,7].includes(body.days)) {
      const { error } = await db.from("companion_state").upsert({user_key:owner,followup_days:body.days},{onConflict:"user_key"});
      if (error) throw error;
      return json({ok:true});
    }
    if (body.action === "undo") {
      const {data,error} = await db.rpc("vivian_undo",{p_owner:owner});
      if (error) throw error;
      return json({ok:data},data?200:409);
    }
    const find = typeof body.find === "string" ? body.find.trim() : "";
    const change = typeof body.change === "string" ? body.change.trim() : null;
    if (!["forget","correct"].includes(body.action) || find.length<2 || find.length>160 ||
        (body.action==="correct" && (!change || change===find || change.length>160 || isSecretLike(change))) ||
        (body.token !== undefined && !/^[a-f0-9]{32}$/.test(String(body.token)))) return json({},400);
    const {data,error} = await db.rpc("vivian_revise",{ p_owner:owner,p_find:find,
      p_new:body.action==="correct"?change:null,p_confirm:body.token??null });
    if (error) throw error;
    return json(data,data.stale ? 409:200);
  } catch { return json({error:"Memory operation unavailable"},503); }
}
