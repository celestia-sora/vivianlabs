import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { runConsolidation } from "@/lib/memory-consolidation";
import { memoryConsolidationEnabled } from "@/lib/memory-v2";
import { refreshMemory } from "@/lib/refresh-memory";

export const maxDuration = 60;
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`)
    return new Response(null, { status: 401 });
  if (!memoryConsolidationEnabled() || process.env.MEMORY_LIFECYCLE !== "1")
    return Response.json({ enabled: false });
  const signal = AbortSignal.any([request.signal, AbortSignal.timeout(52000)]);
  try {
    const db = getSupabaseAdmin(signal);
    const cleanup = await db.from("memory_undo").delete().lt("expires_at", new Date().toISOString());
    if (cleanup.error) throw cleanup.error;
    const summarize = process.env.MEMORY_SLEEP_SUMMARY === "1";
    const { data, error } = await db.rpc("vivian_sleep_claim", { p_limit: summarize ? 3 : 12 });
    if (error) throw error;
    const queue = data as { owner_key: string }[];
    let completed = 0;
    async function worker() {
      while (queue.length && !signal.aborted) {
        const { owner_key: owner } = queue.shift()!;
        const stats = await runConsolidation(db, owner);
        if (!stats.ok) continue;
        if (summarize && !(await refreshMemory(owner, signal)).ok) continue;
        const result = await db.from("companion_state").update({ sleep_at: new Date().toISOString() }).eq("user_key", owner);
        if (!result.error) completed++;
      }
    }
    const claimed = queue.length;
    await Promise.all([worker(), worker(), worker()]);
    return Response.json({ claimed, completed }, { status: claimed === completed ? 200 : 503 });
  } catch {
    return Response.json({ error: "Sleep cycle unavailable" }, { status: 503 });
  }
}
