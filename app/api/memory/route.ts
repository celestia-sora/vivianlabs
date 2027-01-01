import { requireAuthorizedUser } from "@/lib/auth/server";
import { NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { defaultCompanionState } from "@/lib/companion";
import { loadMemorySummary } from "@/lib/companion-store";
import { resetCompanionData } from "@/lib/reset-companion";

export async function GET(request: Request) {
  const { user, denied } = await requireAuthorizedUser(request);
  if (denied) return denied;
  const userKey = user.id;
  try {
    const supabase = getSupabaseAdmin();
    const query = supabase.from("memories")
      .select(`id,memory,category,importance,updated_at,last_used_at,use_count${process.env.MEMORY_DOTS === "1" ? ",pinned" : ""}` as const)
      .eq("user_key", userKey);
    if (process.env.MEMORY_LIFECYCLE === "1") query.eq("superseded",false).is("superseded_by",null);
    if (process.env.MEMORY_DOTS === "1") query.order("pinned", { ascending: false });
    const { data, error } = await query.order("importance", { ascending: false }).order("updated_at", { ascending: false }).limit(30);
    if (error) throw error;
    const { data: conversation } = await supabase.from("conversations").select("id").eq("user_key", userKey).order("updated_at", { ascending: false }).limit(1).maybeSingle();
    const { data: messages } = conversation ? await supabase.from("messages").select("role,content,created_at").eq("conversation_id", conversation.id).order("created_at", { ascending: false }).limit(100) : { data: [] };
    let companion: unknown = defaultCompanionState();
    let memorySummary: string | undefined;
    try {
      const loaded = await supabase.from("companion_state").select("affinity,trust,familiarity,mood,mood_intensity,last_idle_at,last_interaction_at").eq("user_key", userKey).maybeSingle();
      if (!loaded.error && loaded.data) companion = loaded.data;
    } catch { /* table may not exist yet */ }
    try {
      memorySummary = await loadMemorySummary(userKey, supabase);
    } catch { /* Preserve the client’s last good summary if the read fails. */ }
    return NextResponse.json({ memories: data ?? [], messages: messages ?? [], companion, memorySummary }, { headers: { "Cache-Control": "private, no-store" } });
  } catch {
    console.error("Memory load failed");
    return NextResponse.json({ memories: [], error: "Memory database is not ready" }, { status: 503 });
  }
}

export async function POST(request: Request) {
  const { user, denied } = await requireAuthorizedUser(request);
  if (denied) return denied;
  const userKey = user.id;
  try {
    const body = (await request.json()) as { memory?: string; category?: string; importance?: number };
    const memory = body.memory?.trim();
    if (!memory || memory.length > 500) return NextResponse.json({ error: "Invalid memory" }, { status: 400 });
    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase.from("memories").upsert({ user_key: userKey, memory, category: body.category ?? "general", importance: Math.min(5, Math.max(1, body.importance ?? 3)), updated_at: new Date().toISOString() }, { onConflict: "user_key,memory" }).select().single();
    if (error) throw error;
    return NextResponse.json({ memory: data });
  } catch {
    console.error("Memory save failed");
    return NextResponse.json({ error: "Memory database is not ready" }, { status: 503 });
  }
}

export async function PATCH(request: Request) {
  const { user, denied } = await requireAuthorizedUser(request);
  if (denied) return denied;
  const userKey = user.id;
  try {
    const body = (await request.json()) as { id?: number; pinned?: boolean; memory?: string; category?: string; importance?: number };
    if (typeof body.pinned === "boolean" && Number.isInteger(body.id) && process.env.MEMORY_DOTS === "1") {
      const { data, error } = await getSupabaseAdmin().from("memories").update({ pinned: body.pinned })
        .eq("user_key", userKey).eq("id", body.id).select("id,pinned").single();
      if (error) throw error;
      return NextResponse.json({ memory: data });
    }
    const memory = body.memory?.trim();
    if (!Number.isInteger(body.id) || !memory || memory.length > 500) return NextResponse.json({ error: "Invalid memory" }, { status: 400 });
    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase.from("memories").update({ memory, category: body.category ?? "general", importance: Math.min(5, Math.max(1, body.importance ?? 3)), updated_at: new Date().toISOString() }).eq("user_key", userKey).eq("id", body.id).select().single();
    if (error) throw error;
    return NextResponse.json({ memory: data });
  } catch {
    console.error("Memory update failed");
    return NextResponse.json({ error: "Memory database is not ready" }, { status: 503 });
  }
}

export async function DELETE(request: Request) {
  const { user, denied } = await requireAuthorizedUser(request);
  if (denied) return denied;
  const userKey = user.id;
  try {
    const body = (await request.json()) as { scope?: "conversation" | "memory" | "all"; id?: number };
    const supabase = getSupabaseAdmin();
    if (body.scope === "all") {
      await resetCompanionData(supabase, userKey);
      return NextResponse.json({ ok: true, memories: [], messages: [], companion: defaultCompanionState() }, { headers: { "Cache-Control": "no-store" } });
    }
    if (body.scope === "memory" && Number.isInteger(body.id)) {
      const { error } = await supabase.from("memories").delete().eq("user_key", userKey).eq("id", body.id);
      if (error) throw error;
      return NextResponse.json({ ok: true });
    }
    if (body.scope === "conversation") {
      const { data: conversations, error } = await supabase.from("conversations").select("id").eq("user_key", userKey);
      if (error) throw error;
      const ids = (conversations ?? []).map((conversation) => conversation.id);
      if (ids.length) {
        const { error: messageError } = await supabase.from("messages").delete().in("conversation_id", ids);
        if (messageError) throw messageError;
      }
      return NextResponse.json({ ok: true });
    }
    return NextResponse.json({ error: "Invalid delete request" }, { status: 400 });
  } catch {
    console.error("Memory delete failed");
    return NextResponse.json({ error: "Memory database is not ready" }, { status: 503 });
  }
}
