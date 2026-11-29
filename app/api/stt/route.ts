import { requireApiAccess } from "@/lib/auth/server";
import { NextResponse } from "next/server";
import { rateLimit, rateLimitedResponse } from "@/lib/rate-limit";

export const maxDuration = 30;

export async function POST(request: Request) {
  const denied = await requireApiAccess(request);
  if (denied) return denied;
  const quota = rateLimit(request, "stt", 12);
  if (!quota.allowed) return rateLimitedResponse(quota.retryAfter);
  const key = process.env.ELEVENLABS_API_KEY;
  if (!key) return NextResponse.json({ error: "ELEVENLABS_API_KEY is not configured", status: 500 }, { status: 500 });
  const incoming = await request.formData(); const file = incoming.get("file");
  if (!(file instanceof File)) return NextResponse.json({ error: "Audio file is required" }, { status: 400 });
  if (!file.size) return NextResponse.json({ error: "Audio file is empty" }, { status: 400 });
  if (file.size > 25 * 1024 * 1024) return NextResponse.json({ error: "Audio file is too large", status: 413 }, { status: 413 });
  const form = new FormData();
  form.append("file", file, file.name || "vivian-recording");
  form.append("model_id", "scribe_v2");
  form.append("tag_audio_events", "false");
  form.append("diarize", "false");
  form.append("timestamps_granularity", "none");
  // bias scribe toward names it commonly mishears
  for (const term of ["Vivian", "วิเวียน", "โซระจัง", "sorachan"]) form.append("keyterms", term);
  const requestedLanguage = incoming.get("language");
  const language = requestedLanguage === "en" || requestedLanguage === "ja" || requestedLanguage === "ko" || requestedLanguage === "zh" || requestedLanguage === "th" ? requestedLanguage : null;
  // anchor to ui language so room noise doesn't flip script
  if (language) form.append("language_code", language);
  let response: Response;
  let data: unknown;
  const providerStarted = Date.now();
  try {
    response = await fetch("https://api.elevenlabs.io/v1/speech-to-text", { method: "POST", headers: { "xi-api-key": key }, body: form, signal: AbortSignal.timeout(25000) });
    if (response.ok) data = await response.json();
  } catch (error) {
    console.warn("ElevenLabs STT timed out or failed", error);
    return NextResponse.json({ error: "แกะเสียงไม่ทันแฮะ ลองพูดใหม่อีกทีนะ" }, { status: 504 });
  }
  if (!response.ok) {
    console.warn("ElevenLabs STT rejected", { status: response.status, mimeType: file.type, size: file.size });
    const clientStatus = response.status === 401 || response.status === 403 ? 502 : response.status;
    return NextResponse.json(
      { error: "ElevenLabs STT request failed", code: "STT_UPSTREAM", status: clientStatus, upstreamStatus: response.status },
      { status: clientStatus, headers: { "Cache-Control": "no-store" } },
    );
  }
  const providerDurationMs = Date.now() - providerStarted;
  if (typeof data !== "object" || data === null || !("text" in data) || typeof data.text !== "string") {
    console.warn("ElevenLabs STT returned an invalid response", { mimeType: file.type, size: file.size, language, providerDurationMs });
    return NextResponse.json({ error: "ระบบถอดเสียงแอบเอ๋อ ลองพูดใหม่อีกทีน้า" }, { status: 502, headers: { "Cache-Control": "no-store" } });
  }
  const detectedLanguage = "language_code" in data && typeof data.language_code === "string" ? data.language_code : null;
  const languageProbability = "language_probability" in data && typeof data.language_probability === "number" ? data.language_probability : null;
  console.info("ElevenLabs STT complete", {
    mimeType: file.type,
    size: file.size,
    language,
    detectedLanguage,
    languageProbability,
    transcriptCharacters: data.text.length,
    providerDurationMs,
  });
  return NextResponse.json({ text: data.text }, { headers: { "Cache-Control": "no-store", "Server-Timing": `scribe;dur=${providerDurationMs}` } });
}
