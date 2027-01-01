import { requireAuthorizedUser } from "@/lib/auth/server";
import { NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { loadMemorySummary, saveMemorySummary } from "@/lib/companion-store";
import { memoryConsolidationEnabled } from "@/lib/memory-v2";
import { runConsolidation } from "@/lib/memory-consolidation";
import { refreshMemory } from "@/lib/refresh-memory";

export const maxDuration = 45;
const json = (value: unknown, status = 200) => NextResponse.json(value, { status, headers: { "Cache-Control": "private, no-store" } });
export async function GET(request: Request) {
  const { user, denied } = await requireAuthorizedUser(request);
  if (denied) return denied;
  try {
    const supabase = getSupabaseAdmin();
    const summary = await loadMemorySummary(user.id, supabase);
    return json({ summary });
  } catch {
    return json({ error: "Memory summary unavailable" }, 503);
  }
}

export async function POST(request: Request) {
  const { user, denied } = await requireAuthorizedUser(request);
  if (denied) return denied;

  let body: Record<string, unknown> = {};
  try {
    const text = await request.text();
    if (text.trim()) body = JSON.parse(text);
  } catch {
    // empty or non-json body defaults to summary generation
  }

  if (body?.consolidate === true) {
    if (!memoryConsolidationEnabled()) {
      return NextResponse.json({ ok: false, enabled: false }, { status: 503 });
    }
    try {
      const supabase = getSupabaseAdmin();
      const stats = await runConsolidation(supabase, user.id);
      if (!stats.ok && stats.reason === "lease-held") {
        return NextResponse.json({ ok: false, running: true }, { status: 409 });
      }
      return NextResponse.json({ ok: stats.ok, stats });
    } catch {
      console.warn("Consolidation route unavailable", { code: "MEMORY_CONSOLIDATION_FAILED" });
      return NextResponse.json({ ok: false, error: "Consolidation database is not ready" }, { status: 503 });
    }
  }

  return refreshMemory(user.id, request.signal);
}

export async function PATCH(request: Request) {
  const { user, denied } = await requireAuthorizedUser(request);
  if (denied) return denied;
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }
  const summary =
    body && typeof body === "object" && !Array.isArray(body) && typeof (body as Record<string, unknown>).summary === "string"
      ? ((body as Record<string, unknown>).summary as string).trim().slice(0, 2000)
      : null;
  if (summary === null) return NextResponse.json({ error: "Invalid summary" }, { status: 400 });
  try {
    const supabase = getSupabaseAdmin();
    await saveMemorySummary(user.id, summary, supabase);
    return json({ summary });
  } catch {
    return json({ error: "Memory summary unavailable" }, 503);
  }
}
