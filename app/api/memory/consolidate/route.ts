import { requireAuthorizedUser } from "@/lib/auth/server";
import { NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { beginMemorySummaryRefresh, commitGeneratedMemorySummary, loadMemorySummary, saveMemorySummary } from "@/lib/companion-store";
import { isSecretLike, isExpiredMood, memoryConsolidationEnabled, type V2MemoryRow } from "@/lib/memory-v2";
import { runConsolidation } from "@/lib/memory-consolidation";
import {
  buildGroqSummaryPayload,
  buildMemorySummaryInput,
  isMissingSupersededColumnError,
  usableMemorySummary,
  MEMORY_SUMMARY_SYSTEM_PROMPT,
  sanitizeSummaryText,
} from "@/lib/memory-summary";

const json = (value: unknown, status = 200) => NextResponse.json(value, { status, headers: { "Cache-Control": "private, no-store" } });
const groqMemoryModelName = () =>
  process.env.GROQ_MEMORY_MODEL ?? "openai/gpt-oss-20b";
const groqFallbackModelName = () =>
  process.env.GROQ_MODEL ?? "qwen/qwen3.8-27b";
const geminiSummaryModelName = () => {
  const custom = process.env.GEMINI_MODEL;
  if (custom && !custom.startsWith("gemini-3")) return custom;
  return "gemini-2.5-flash";
};

async function callGroqSummary(apiKey: string, model: string, userContent: string): Promise<{ summary: string; status?: number; finishReason?: string }> {
  const response = await fetch("https://api.groq.com/openai/v1/chat/completions", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    signal: AbortSignal.timeout(30000),
    body: JSON.stringify(buildGroqSummaryPayload(model, userContent)),
  });
  if (!response.ok) {
    console.warn("Groq summary generation failed", { model, status: response.status });
    return { summary: "", status: response.status };
  }
  const data = await response.json() as {
    choices?: Array<{ finish_reason?: string; message?: { content?: string | null } }>;
  };
  const choice = data.choices?.[0];
  const summary = choice?.finish_reason === "length" ? "" : sanitizeSummaryText(choice?.message?.content ?? "");
  if (!summary) {
    console.warn("Groq summary generation returned empty content", { model, finishReason: choice?.finish_reason ?? "unknown" });
  }
  return { summary, status: response.status, finishReason: choice?.finish_reason };
}

async function callGeminiSummary(apiKey: string, userContent: string): Promise<string> {
  const model = geminiSummaryModelName();
  const response = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey.trim())}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: AbortSignal.timeout(30000),
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: MEMORY_SUMMARY_SYSTEM_PROMPT }] },
        contents: [{ role: "user", parts: [{ text: userContent }] }],
        generationConfig: { temperature: 0.4, maxOutputTokens: 1000 },
      }),
    },
  );
  if (!response.ok) {
    console.warn("Gemini summary generation failed", { model, status: response.status });
    return "";
  }
  const data = await response.json() as {
    candidates?: Array<{ finishReason?: string; content?: { parts?: Array<{ thought?: boolean; text?: string }> } }>;
  };
  const candidate = data.candidates?.[0];
  if (candidate?.finishReason && candidate.finishReason !== "STOP") return "";
  const text = candidate?.content?.parts?.filter(p => !p.thought).map((p) => p.text ?? "").join("") ?? "";
  return sanitizeSummaryText(text);
}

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

  const groqApiKey = process.env.GROQ_API_KEY?.trim() ?? "";
  const geminiApiKey = process.env.GEMINI_API_KEY?.trim() ?? "";
  try {
    const supabase = getSupabaseAdmin();
    const snapshot = await beginMemorySummaryRefresh(user.id, supabase);
    const unchanged = async () => json({
      summary: usableMemorySummary(await loadMemorySummary(user.id, supabase)),
      updated: false,
      reason: "insufficient-evidence",
    });

    // fallback if superseded_by migration isn't applied yet
    let memories: V2MemoryRow[] = [];
    const primaryQuery = await supabase
      .from("memories")
      .select("memory,category,importance,superseded_by,type,last_accessed_at,last_used_at,created_at,updated_at")
      .eq("user_key", user.id)
      .is("superseded_by", null)
      .order("importance", { ascending: false })
      .order("updated_at", { ascending: false })
      .limit(100);

    if (primaryQuery.error) {
      if (!isMissingSupersededColumnError(primaryQuery.error)) throw primaryQuery.error;
      const fallbackQuery = await supabase
        .from("memories")
        .select("memory, category, importance")
        .eq("user_key", user.id)
        .order("importance", { ascending: false })
        .order("updated_at", { ascending: false })
        .limit(100);
      if (fallbackQuery.error) throw fallbackQuery.error;
      memories = (fallbackQuery.data ?? []) as V2MemoryRow[];
    } else {
      memories = (primaryQuery.data ?? []) as V2MemoryRow[];
    }

    const convs = await supabase.from("conversations").select("id")
      .eq("user_key", user.id).order("updated_at", { ascending: false }).limit(5);
    if (convs.error) throw convs.error;
    const ids = (convs.data ?? []).map(c => c.id);
    const recent = ids.length ? await supabase.from("messages").select("content")
      .in("conversation_id", ids).eq("role", "user").order("created_at", { ascending: false }).limit(30)
      : { data: [], error: null };
    if (recent.error) throw recent.error;
    const facts = memories.filter(m => typeof m.memory === "string" && !isSecretLike(m.memory) &&
      !isSecretLike(m.category ?? "") && !isExpiredMood(m) && !/^(?:mood expired|consolidated duplicate) \(\d+\)$/i.test(m.memory.trim()));
    const messages = (recent.data ?? []).filter(m => typeof m.content === "string" && !isSecretLike(m.content));
    const input = buildMemorySummaryInput(facts, messages, isSecretLike(snapshot.summary) ? "" : snapshot.summary);
    if (!input.count) return await unchanged();
    if (!groqApiKey && !geminiApiKey) return json({ error: "No summary provider configured" }, 503);

    const userContent = input.text;
    let summary = "";

    if (groqApiKey) {
      const primaryModel = groqMemoryModelName();
      const first = await callGroqSummary(groqApiKey, primaryModel, userContent).catch(() => {
        console.warn("Groq primary summary request error");
        return { summary: "" };
      });
      summary = first.summary;

      const fallbackModel = groqFallbackModelName();
      if (!summary && fallbackModel !== primaryModel) {
        const second = await callGroqSummary(groqApiKey, fallbackModel, userContent).catch(() => {
          console.warn("Groq fallback summary request error");
          return { summary: "" };
        });
        summary = second.summary;
      }
    }

    if (!summary && geminiApiKey) {
      summary = await callGeminiSummary(geminiApiKey, userContent).catch(() => {
        console.warn("Gemini fallback summary request error");
        return "";
      });
    }

    if (!summary) return json({ error: "Summary generation failed" }, 503);
    summary = usableMemorySummary(summary);
    if (!summary || isSecretLike(summary)) return await unchanged();
    if (!await commitGeneratedMemorySummary(user.id, summary, snapshot.revision, supabase)) {
      return json({ error: "Summary changed during generation", code: "SUMMARY_CHANGED" }, 409);
    }
    return json({ summary, updated: true });
  } catch {
    console.warn("Memory summary generation unavailable");
    return json({ error: "Memory summary unavailable" }, 503);
  }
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
