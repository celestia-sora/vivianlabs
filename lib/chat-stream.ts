export interface TokenTiming { preparationMs: number; providerMs: number }

export interface ChatStreamControl {
  emit: (event: Record<string, unknown>) => void;
  emitReply: (status: number, data: unknown) => void;
}

type ChatProviderOutputCode = "length" | "blocked" | "incomplete" | "invalid";

export class ChatProviderOutputError extends Error {
  readonly code: ChatProviderOutputCode;
  constructor(code: ChatProviderOutputCode) {
    super("Chat provider output " + code + ".");
    this.name = "ChatProviderOutputError";
    this.code = code;
  }
}

const geminiBlocked = new Set(["SAFETY", "RECITATION", "BLOCKLIST", "PROHIBITED_CONTENT", "SPII", "IMAGE_SAFETY", "IMAGE_PROHIBITED_CONTENT", "IMAGE_RECITATION"]);

// Consume provider SSE without exposing unsanitized dialogue to the UI.
export async function readProviderStream(
  response: Response,
  format: "openai" | "gemini",
  firstToken: () => void,
  onDelta?: (delta: string) => void,
): Promise<Response> {
  if (!response.ok || !response.headers.get("content-type")?.includes("text/event-stream")) return response;
  if (!response.body) throw new ChatProviderOutputError("incomplete");
  const reader = response.body.getReader(), decoder = new TextDecoder();
  let buffer = "", text = "", observed = false, stopped = false, done = false;
  const normalStop = format === "openai" ? "stop" : "STOP";
  let grounding: unknown;
  const annotations: unknown[] = [];
  const event = (value: string) => {
    if (value.length > 128_000) throw new ChatProviderOutputError("invalid");
    const data = value.split("\n").filter(line => line === "data" || line.startsWith("data:"))
      .map(line => line.slice(5).replace(/^ /, "")).join("\n").trim();
    if (!data) return;
    if (done) throw new ChatProviderOutputError("invalid");
    if (data === "[DONE]") {
      // Groq's transport sentinel is not a successful finish reason.
      if (format !== "openai" || !stopped) throw new ChatProviderOutputError("incomplete");
      done = true;
      return;
    }
    let parsed;
    try { parsed = JSON.parse(data); } catch { throw new ChatProviderOutputError("invalid"); }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed) || parsed.error) throw new ChatProviderOutputError("invalid");
    const candidate = parsed.candidates?.[0], choice = parsed.choices?.[0];
    const reason = format === "openai" ? choice?.finish_reason : candidate?.finishReason;
    const blockReason = format === "gemini" ? parsed.promptFeedback?.blockReason : undefined;
    if (reason === "length" || reason === "MAX_TOKENS") throw new ChatProviderOutputError("length");
    if ((blockReason && blockReason !== "BLOCK_REASON_UNSPECIFIED") || reason === "content_filter" || geminiBlocked.has(reason)) {
      throw new ChatProviderOutputError("blocked");
    }
    if (reason != null && reason !== normalStop && !(format === "gemini" && reason === "FINISH_REASON_UNSPECIFIED")) {
      throw new ChatProviderOutputError("incomplete");
    }
    const parts = candidate?.content?.parts;
    const delta = format === "openai" ? choice?.delta?.content : Array.isArray(parts) ? parts
      .filter(part => part && !part.thought && typeof part.text === "string").map(part => part.text).join("") : undefined;
    if (typeof delta === "string" && delta) {
      if (stopped) throw new ChatProviderOutputError("invalid");
      if (!observed) { observed = true; firstToken(); }
      text += delta;
      if (text.length > 100_000) throw new ChatProviderOutputError("invalid");
      onDelta?.(delta);
    }
    if (Array.isArray(choice?.delta?.annotations)) annotations.push(...choice.delta.annotations);
    if (candidate?.groundingMetadata) grounding = candidate.groundingMetadata;
    if (reason === normalStop) stopped = true;
  };
  try {
    while (true) {
      const chunk = await reader.read();
      buffer += decoder.decode(chunk.value, { stream: !chunk.done });
      // An SSE event needs a blank separator, and a CRLF may straddle chunks.
      let boundary: RegExpExecArray | null;
      while ((boundary = /(?:\r\n|\r(?!\n)|\n)(?:\r\n|\r(?!\n)|\n)/.exec(buffer))) {
        const end = boundary.index + boundary[0].length;
        if (!chunk.done && end === buffer.length && boundary[0].endsWith("\r")) break;
        event(buffer.slice(0, boundary.index).replace(/\r\n?/g, "\n"));
        buffer = buffer.slice(end);
      }
      if (buffer.length > 128_000) throw new ChatProviderOutputError("invalid");
      if (chunk.done) break;
    }
    // No event is dispatched from an unterminated tail at EOF.
    if (!stopped || (format === "openai" && !done) || !text.trim()) throw new ChatProviderOutputError("incomplete");
    return Response.json(format === "openai"
      ? { choices: [{ finish_reason: normalStop, message: { content: text, annotations } }] }
      : { candidates: [{ finishReason: normalStop, content: { parts: [{ text }] }, groundingMetadata: grounding }] });
  } catch (error) { await reader.cancel().catch(() => {}); throw error; }
  finally { reader.releaseLock(); }
}

// timing-only ndjson; final reply keeps the sanitized json contract
export function timedChatResponse(
  reply: (
    firstToken: (provider: string, timing?: TokenTiming) => void,
    stream: ChatStreamControl,
  ) => Promise<Response>,
): Response {
  let cancelled = false;
  let replyEmitted = false;
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      const emit = (value: unknown) => {
        if (!cancelled) controller.enqueue(encoder.encode(`${JSON.stringify(value)}\n`));
      };
      const control: ChatStreamControl = {
        emit: (event) => emit(event),
        emitReply: (status, data) => {
          if (replyEmitted) return;
          replyEmitted = true;
          emit({ event: "reply", status, data });
        },
      };
      try {
        const response = await reply(
          (provider, timing) => emit({ event: "first_token", provider, timing }),
          control,
        );
        if (!replyEmitted) {
          emit({ event: "reply", status: response.status, data: await response.json() });
        }
      } catch {
        if (!replyEmitted) {
          emit({ event: "reply", status: 500, data: { error: "Chat request failed" } });
        }
      } finally {
        if (!cancelled) controller.close();
      }
    },
    cancel() { cancelled = true; },
  });
  return new Response(stream, { headers: { "Content-Type": "application/x-ndjson", "Cache-Control": "no-store, no-transform", "X-Accel-Buffering": "no" } });
}

export async function readChatResponse<T>(
  response: Response,
  firstToken: (provider: string, timing?: TokenTiming) => void,
  onEvent?: (event: Record<string, unknown>) => void,
): Promise<{ data: T; ok: boolean }> {
  if (!response.headers.get("content-type")?.includes("application/x-ndjson")) return { data: await response.json() as T, ok: response.ok };
  if (!response.body) throw new Error("Chat response is empty.");
  const reader = response.body.getReader(), decoder = new TextDecoder();
  let buffer = "", result: { data: T; ok: boolean } | undefined;
  try {
    while (true) {
      const chunk = await reader.read();
      buffer += decoder.decode(chunk.value, { stream: !chunk.done });
      let end: number;
      while ((end = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, end); buffer = buffer.slice(end + 1);
        if (line.length > 256_000) throw new Error("Chat response exceeds limit.");
        if (!line.trim()) continue;
        const event = JSON.parse(line) as Record<string, unknown>;
        onEvent?.(event);
        if (event.event === "first_token") {
          const timing = event.timing as TokenTiming | undefined;
          firstToken(String(event.provider), timing && Number.isFinite(timing.preparationMs) && Number.isFinite(timing.providerMs) ? timing : undefined);
        }
        if (event.event === "reply") result = { data: event.data as T, ok: Number(event.status) >= 200 && Number(event.status) < 300 };
      }
      if (buffer.length > 256_000) throw new Error("Chat response exceeds limit.");
      if (chunk.done) break;
    }
    if (!result) throw new Error("Chat response ended before its reply.");
    return result;
  } catch (error) { await reader.cancel().catch(() => {}); throw error; }
  finally { reader.releaseLock(); }
}
