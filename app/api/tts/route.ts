import { isSorachanEmail } from "@/lib/auth/policy";
import { requireAuthorizedUser } from "@/lib/auth/server";
import { NextResponse } from "next/server";
import { rateLimit, rateLimitedResponse } from "@/lib/rate-limit";
import { hasStandaloneAudioEventTag, speechText, speechTextWithAudioTags } from "@/lib/speech";
import { normalizeSpeechLanguage, resolveElevenLabsVoiceId } from "@/lib/elevenlabs-voice";

export const maxDuration = 30;

// bound upstream wait so ui doesn't stay stuck thinking
const upstreamTimeoutMs = 14_000;

export async function POST(request: Request): Promise<Response> {
  const { user, denied } = await requireAuthorizedUser(request);
  if (denied) return denied;
  const quota = rateLimit(request, `tts:${user.id}`, 30);
  if (!quota.allowed) return rateLimitedResponse(quota.retryAfter);
  const startedAt = Date.now();
  const apiKey = process.env.ELEVENLABS_API_KEY;
  if (!apiKey) return NextResponse.json({ error: "ELEVENLABS_API_KEY is not configured" }, { status: 500 });

  let body: unknown;
  try { body = await request.json(); }
  catch { return NextResponse.json({ error: "Invalid JSON body", status: 400 }, { status: 400 }); }
  if (!body || typeof body !== "object" || Array.isArray(body)) return NextResponse.json({ error: "Text is required", status: 400 }, { status: 400 });
  const { text, language, voiceId: reqVoiceId } = body as Record<string, unknown>;
  if (typeof text !== "string" || text.length > 5000) return NextResponse.json({ error: "Text is required and must be under 5000 characters", status: 400 }, { status: 400 });

  const effectiveVoiceId = await resolveElevenLabsVoiceId(reqVoiceId, user.id, undefined, isSorachanEmail(user.email));
  if (!effectiveVoiceId) return NextResponse.json({ error: "ELEVENLABS_VOICE_ID is not configured and no voiceId provided", status: 500 }, { status: 500 });

  const speechLanguage = normalizeSpeechLanguage(language);
  const cleanText = speechText(text, speechLanguage);
  const taggedText = speechTextWithAudioTags(text, speechLanguage);
  if (!cleanText && !hasStandaloneAudioEventTag(taggedText)) return NextResponse.json({ error: "Text must contain spoken words or a supported non-verbal audio tag", status: 400 }, { status: 400 });
  if (cleanText.length > 2000 || taggedText.length > 2000) return NextResponse.json({ error: "Prepared speech must be under 2000 characters for ElevenLabs v4", status: 400 }, { status: 400 });
  const providerStarted = Date.now();
  let phase = "request";
  try {
    const response = await fetch("https://api.elevenlabs.io/v1/text-to-dialogue?output_format=mp3_44100_128", {
      method: "POST",
      headers: {
        "xi-api-key": apiKey,
        "Content-Type": "application/json",
      },
      signal: AbortSignal.timeout(upstreamTimeoutMs),
      body: JSON.stringify({
        inputs: [{ text: taggedText, voice_id: effectiveVoiceId }],
        model_id: "eleven_v4",
        language_code: speechLanguage === "th" ? "th" : speechLanguage === "ja" || speechLanguage === "ko" || speechLanguage === "zh" || speechLanguage === "en" ? speechLanguage : undefined,
        apply_text_normalization: "auto",
      }),
    });

    if (!response.ok) {
      console.warn("ElevenLabs TTS rejected", { status: response.status, elapsedMs: Date.now() - startedAt, textLength: cleanText.length });
      // don't forward 401/403 or authFetch treats it as expired session
      const clientStatus = response.status === 401 || response.status === 403 ? 502 : response.status;
      return NextResponse.json(
        { error: "ElevenLabs TTS request failed", code: "TTS_UPSTREAM", status: clientStatus, upstreamStatus: response.status },
        { status: clientStatus, headers: { "Cache-Control": "no-store" } },
      );
    }
    phase = "audio";
    const audio = await response.arrayBuffer();
    if (audio.byteLength === 0) {
      console.warn("ElevenLabs TTS empty", { elapsedMs: Date.now() - startedAt, textLength: cleanText.length });
      return NextResponse.json({ error: "ElevenLabs returned no audio", code: "TTS_UPSTREAM", status: 502 }, { status: 502, headers: { "Cache-Control": "no-store" } });
    }
    const elapsedMs = Date.now() - startedAt;
    console.info("ElevenLabs TTS ready", { elapsedMs, textLength: cleanText.length, language: speechLanguage, bytes: audio.byteLength, voiceId: effectiveVoiceId });
    return new NextResponse(audio, { headers: { "Content-Type": "audio/mpeg", "Cache-Control": "no-store", "Server-Timing": `elevenlabs;dur=${Date.now() - providerStarted}, tts_route;dur=${elapsedMs}` } });
  } catch (error) {
    const name = error instanceof Error ? error.name : "unknown";
    const timedOut = name === "TimeoutError" || name === "AbortError";
    const status = timedOut ? 504 : 502;
    console.warn("ElevenLabs TTS unavailable", { phase, elapsedMs: Date.now() - startedAt, textLength: cleanText.length, error: name });
    return NextResponse.json({
      error: timedOut ? "เสียงตอบกลับช้าไปนิดนึง ลองอีกทีนะ" : "ระบบเสียงสะดุดไปแป๊บ ลองใหม่อีกทีน้า",
      code: timedOut ? "TTS_TIMEOUT" : "TTS_UPSTREAM",
      status,
    }, { status, headers: { "Cache-Control": "no-store" } });
  }
}
