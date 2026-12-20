import type { SupabaseClient } from "@supabase/supabase-js";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { decayCompanionState, type CompanionState, defaultCompanionState, normalizeMood, clampScore } from "@/lib/companion";

type Row = {
  affinity: number;
  trust: number;
  familiarity: number;
  mood: string;
  mood_intensity: number;
  conversation_summary: string | null;
  last_idle_at: string | null;
  last_interaction_at: string | null;
};

function fromRow(row: Row): CompanionState {
  return {
    affinity: clampScore(row.affinity),
    trust: clampScore(row.trust),
    familiarity: clampScore(row.familiarity),
    mood: normalizeMood(row.mood),
    moodIntensity: clampScore(row.mood_intensity),
    conversationSummary: row.conversation_summary?.trim() ?? "",
    lastIdleAt: row.last_idle_at,
    lastInteractionAt: row.last_interaction_at,
  };
}

export function normalizeCompanionUserKey(userKey: string): string {
  const trimmed = userKey.trim();
  if (!trimmed) throw new Error("A companion identity is required");
  return trimmed;
}

export async function loadCompanionState(userKey: string, db?: SupabaseClient): Promise<CompanionState> {
  const fallback = defaultCompanionState();
  const ownerKey = userKey.trim();
  if (!ownerKey) return fallback;
  try {
    const supabase = db ?? getSupabaseAdmin();
    const { data, error } = await supabase
      .from("companion_state")
      .select("affinity,trust,familiarity,mood,mood_intensity,conversation_summary,last_idle_at,last_interaction_at")
      .eq("user_key", ownerKey)
      .maybeSingle();
    if (error || !data) return fallback;
    return decayCompanionState(fromRow(data as Row));
  } catch {
    console.warn("Companion state unavailable");
    return fallback;
  }
}

export async function saveCompanionState(userKey: string, state: CompanionState, db?: SupabaseClient) {
  const ownerKey = userKey.trim();
  if (!ownerKey) return;
  try {
    const supabase = db ?? getSupabaseAdmin();
    await supabase.from("companion_state").upsert({
      user_key: ownerKey,
      affinity: state.affinity,
      trust: state.trust,
      familiarity: state.familiarity,
      mood: state.mood,
      mood_intensity: state.moodIntensity,
      conversation_summary: state.conversationSummary.slice(0, 1800),
      last_idle_at: state.lastIdleAt,
      last_interaction_at: state.lastInteractionAt,
      updated_at: "now", // PostgreSQL transaction time, with microsecond precision
    }, { onConflict: "user_key" });
  } catch {
    console.warn("Companion state save unavailable");
  }
}

export async function loadMemorySummary(userKey: string, db?: SupabaseClient): Promise<string> {
  const ownerKey = normalizeCompanionUserKey(userKey);
  const supabase = db ?? getSupabaseAdmin();
  const { data, error } = await supabase
    .from("companion_state")
    .select("memory_summary")
    .eq("user_key", ownerKey)
    .maybeSingle();
  if (error) throw error;
  return typeof data?.memory_summary === "string" ? data.memory_summary : "";
}

// Anchor a refresh before collecting its inputs. Its final write is update-only:
// even on the first generation, a later account reset cannot resurrect old data.
export async function beginMemorySummaryRefresh(userKey: string, db: SupabaseClient) {
  const owner = normalizeCompanionUserKey(userKey);
  const init = await db.from("companion_state").upsert({ user_key: owner }, { onConflict: "user_key", ignoreDuplicates: true });
  if (init.error) throw init.error;
  const { data, error } = await db.from("companion_state").select("memory_summary,updated_at").eq("user_key", owner).single();
  if (error || !data || typeof data.updated_at !== "string") throw new Error("Summary state unavailable");
  return { summary: typeof data.memory_summary === "string" ? data.memory_summary : "", revision: data.updated_at };
}

export async function commitGeneratedMemorySummary(userKey: string, summary: string, revision: string, db: SupabaseClient) {
  const owner = normalizeCompanionUserKey(userKey);
  // Only send the revision in the filter. Filtering by the summary itself would put private text into request URLs.
  const { data, error } = await db.from("companion_state")
    .update({ memory_summary: summary, updated_at: "now" })
    .eq("user_key", owner).eq("updated_at", revision).select("user_key").maybeSingle();
  if (error) throw error;
  return !!data;
}

export async function saveMemorySummary(userKey: string, summary: string, db?: SupabaseClient): Promise<void> {
  const ownerKey = normalizeCompanionUserKey(userKey);
  const supabase = db ?? getSupabaseAdmin();
  const { error } = await supabase.from("companion_state").upsert({
    user_key: ownerKey,
    memory_summary: summary.trim().slice(0, 2000),
    updated_at: "now", // PostgreSQL transaction time, with microsecond precision
  }, { onConflict: "user_key" });
  if (error) throw error;
}
