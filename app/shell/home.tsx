"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowUp, Loader2, Mic, Square } from "lucide-react";
import Shell, { useShell } from "./shell";
import roomMotion from "./conversation-motion.module.css";
import AIMessage from "@/components/ui/smoothui/ai-message";
import { InlineLoading } from "@/app/components/loading-indicators";
import AIArtifact from "@/components/ui/smoothui/ai-artifact";
import { authFetch } from "@/lib/auth/fetch";
import { readChatResponse } from "@/lib/chat-stream";
import { CHAT_CLIENT_TIMEOUT_MS } from "@/lib/chat-deadline";
import { historyMessage } from "@/lib/chat-history";
import { startPcmCapture, type PcmCapture } from "@/lib/pcm-capture";
import { ScribeRealtimeClient } from "@/lib/scribe-realtime";
import { useVoicePreferences } from "@/lib/use-voice-preferences";
import type { SpeechLanguage } from "@/lib/voice-preferences";

const DAYS_EN = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const DAYS_TH = ["อาทิตย์", "จันทร์", "อังคาร", "พุธ", "พฤหัสบดี", "ศุกร์", "เสาร์"];

interface ChatPayload { text?: string; error?: string; code?: string }

const FENCE = /```(\w*)\n([\s\S]*?)```/g;
function renderText(text: string) {
  const parts: React.ReactNode[] = [];
  let last = 0, index = 0;
  for (const match of text.matchAll(FENCE)) {
    if (match.index > last) parts.push(<span key={`t${index}`} className="vs-text">{text.slice(last, match.index)}</span>);
    const code = match[2].trimEnd();
    parts.push(<AIArtifact key={`a${index}`} title={match[1] || "code"} code={<pre className="vs-code">{code}</pre>} copyText={code} defaultPane="code" />);
    last = match.index + match[0].length;
    index += 1;
  }
  if (last < text.length) parts.push(<span key="tail" className="vs-text">{text.slice(last)}</span>);
  return parts;
}

function HomeChat() {
  const { history, setBusy, calling } = useShell();
  const { language } = useVoicePreferences();
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [recentMessages, setRecentMessages] = useState<{ conversationId: string; sentId?: string; replyId?: string } | null>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const thai = language === "th" || language === "global";
  const day = new Date().getDay();
  const greeting = thai ? `สุขสันต์วัน${DAYS_TH[day]}` : `Happy ${DAYS_EN[day]}`;
  const prompt = thai ? "วันนี้มีอะไรอยู่ในใจ?" : "What's on your mind today?";
  const placeholder = thai ? "คุยกับ Vivian" : "Ask Vivian";
  const messages = history.messages;
  const lastId = messages.length ? messages[messages.length - 1].id : "";
  useEffect(() => {
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    endRef.current?.scrollIntoView({ behavior: reduceMotion ? "auto" : "smooth", block: "end" });
  }, [lastId, sending]);
  useEffect(() => {
    if (!recentMessages) return;
    const delay = recentMessages.conversationId === history.activeConversationId ? 460 : 0;
    const timer = window.setTimeout(() => {
      setRecentMessages((current) => current === recentMessages ? null : current);
    }, delay);
    return () => window.clearTimeout(timer);
  }, [recentMessages, history.activeConversationId]);
  useEffect(() => () => abortRef.current?.abort(), []);

  async function send(value: string) {
    const text = value.trim();
    if (!text || sending || abortRef.current || !history.ready) return;
    const userMessage = historyMessage("me", text);
    const next = [...messages, userMessage];
    const conversationId = history.activeConversationId;
    const replyId = crypto.randomUUID();
    setRecentMessages({ conversationId, sentId: userMessage.id });
    history.setMessages(next);
    setSending(true); setBusy(true); setError(null);
    const abort = new AbortController();
    abortRef.current = abort;
    const timer = window.setTimeout(() => abort.abort(), CHAT_CLIENT_TIMEOUT_MS);
    try {
      const response = await authFetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/x-ndjson" },
        signal: abort.signal,
        body: JSON.stringify({
          mode: "chat",
          conversationId,
          conversationCreate: !history.isCloudConversation(conversationId),
          conversationTitle: history.conversations.find((item) => item.id === conversationId)?.title ?? (text.slice(0, 42) || "Daily Talk"),
          userMessageId: userMessage.id,
          assistantMessageId: replyId,
          messages: next.map((item) => ({ role: item.from === "me" ? "user" : "assistant", content: item.text })),
          character: "Miss",
          language,
          streamAudio: false,
          turnId: crypto.randomUUID(),
        }),
      });
      const { data, ok } = await readChatResponse<ChatPayload>(response, () => {});
      if (!ok && data?.code === "CHAT_UPSTREAM_BUSY" && data.error) {
        setError(data.error);
        return;
      }
      if (!ok || !data?.text) throw new Error(data?.code ?? data?.error ?? "Chat request failed");
      setRecentMessages((current) => ({ conversationId, sentId: current?.conversationId === conversationId ? current.sentId : undefined, replyId }));
      history.setMessages((current) => [...current, historyMessage("vivian", data.text!, replyId)]);
    } catch (caught) {
      if (abort.signal.aborted && abortRef.current !== abort) return;
      const code = caught instanceof Error ? caught.message : "";
      const notice = code.includes("RATE_LIMITED") ? (thai ? "รัวแชตเกินไปแล้ว พักแป๊บนะ" : "Too many messages, take a short break.")
        : code === "QUOTA_EXCEEDED" ? (thai ? "โควตาข้อความวันนี้หมดแล้ว ดูแพ็กเกจที่หน้า More" : "Chat quota reached. See your plan in More.")
        : code === "CHAT_TIMEOUT" || abort.signal.aborted ? (thai ? "Vivian ตอบไม่ทัน ข้อความยังอยู่ในแชตนะ" : "Vivian took too long. Your message is still in the chat.")
        : code === "CHAT_UNAVAILABLE" ? (thai ? "Vivian ยังตอบไม่ได้ตอนนี้ ลองใหม่อีกสักพักนะ" : "Vivian is temporarily unavailable. Try again in a moment.")
        : (thai ? "ยังส่งไม่สำเร็จ ข้อความยังอยู่ในแชตนะ" : "Could not send. Your message is still in the chat.");
      setError(notice);
    } finally {
      window.clearTimeout(timer);
      if (abortRef.current === abort) abortRef.current = null;
      setSending(false); setBusy(false);
    }
  }

  const empty = messages.length === 0;
  const fresh = recentMessages?.conversationId === history.activeConversationId ? recentMessages : null;
  const typing = thai ? "Vivian กำลังพิมพ์…" : "Vivian is typing…";
  return (
    <>
      <div className={`vs-chat ${roomMotion.chatTimeline}${empty ? " is-empty" : ""}`} role="log" aria-live="polite">
        {empty && !history.ready ? <InlineLoading label={thai ? "กำลังเปิดประวัติแชต…" : "Opening chat history…"} /> : empty ? (
          <div className="vs-greeting"><h1>{greeting}</h1><p>{prompt}</p></div>
        ) : (
          <ul className="vs-messages">
            {messages.map((item) => (
              <li key={item.id} data-fresh-chat-message={fresh && (fresh.sentId === item.id || fresh.replyId === item.id) ? "" : undefined}>
                <AIMessage from={item.from === "me" ? "user" : "assistant"} className={item.from === "me" ? "vs-message-user" : "vs-message-vivian"} copyText={item.text}>{renderText(item.text)}</AIMessage>
              </li>
            ))}
            {sending && <li aria-hidden="true"><InlineLoading label={typing} className="vivian-chat-typing" announce={false} /></li>}
            {error && <li className="vs-error" role="alert">{error}</li>}
          </ul>
        )}
        <div ref={endRef} />
      </div>
      <p className="sr-only" role="status">{sending ? typing : ""}</p>
      <div className={`vs-composer ${roomMotion.chatComposer}`}>
        <HomeComposer
          placeholder={placeholder}
          language={language}
          disabled={!history.ready || calling}
          sending={sending}
          onSubmit={(value) => void send(value)}
        />
      </div>
    </>
  );
}

const PREFERRED_MIME_TYPES = ["audio/mp4", "audio/webm;codecs=opus", "audio/webm"];
const DICTATION_STT_TIMEOUT_MS = 28000;

function joinDictation(base: string, transcript: string): string {
  const addition = transcript.trim();
  if (!addition) return base;
  if (!base) return addition;
  return /\s$/.test(base) ? `${base}${addition}` : `${base} ${addition}`;
}

function stopRecorderToBlob(
  recorder: MediaRecorder | null,
  chunks: BlobPart[],
  fallbackMime: string,
): Promise<{ blob: Blob; mimeType: string } | null> {
  if (!recorder) {
    return Promise.resolve(chunks.length ? { blob: new Blob(chunks, { type: fallbackMime }), mimeType: fallbackMime } : null);
  }
  if (recorder.state === "inactive") {
    const mimeType = recorder.mimeType || fallbackMime;
    return Promise.resolve(chunks.length ? { blob: new Blob(chunks, { type: mimeType }), mimeType } : null);
  }
  return new Promise((resolve) => {
    const prevOnStop = recorder.onstop;
    recorder.onstop = (event) => {
      if (typeof prevOnStop === "function") prevOnStop.call(recorder, event);
      const mimeType = recorder.mimeType || fallbackMime;
      resolve(chunks.length ? { blob: new Blob(chunks, { type: mimeType }), mimeType } : null);
    };
    try {
      recorder.stop();
    } catch {
      resolve(chunks.length ? { blob: new Blob(chunks, { type: fallbackMime }), mimeType: fallbackMime } : null);
    }
  });
}

function HomeComposer({
  placeholder,
  language,
  disabled,
  sending,
  onSubmit,
}: {
  placeholder: string;
  language: SpeechLanguage;
  disabled: boolean;
  sending: boolean;
  onSubmit: (value: string) => void;
}) {
  const [draft, setDraft] = useState("");
  const [dictating, setDictating] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [micError, setMicError] = useState<string | null>(null);
  const { setMicBusy } = useShell();
  useEffect(() => { setMicBusy(dictating || transcribing); }, [dictating, setMicBusy, transcribing]);
  useEffect(() => () => setMicBusy(false), [setMicBusy]);

  const draftRef = useRef("");
  const imeEnterRef = useRef<symbol | null>(null);
  const dictatingRef = useRef(false);
  const acceptingScribeRef = useRef(false);
  const unmountedRef = useRef(false);
  useEffect(() => {
    draftRef.current = draft;
  }, [draft]);
  const sessionGenRef = useRef(0);
  const streamRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<BlobPart[]>([]);
  const mimeTypeRef = useRef("audio/webm");
  const scribeRef = useRef<ScribeRealtimeClient | null>(null);
  const scribeOpenRef = useRef(false);
  const realtimeFailedRef = useRef(false);
  const pcmCaptureRef = useRef<PcmCapture | null>(null);
  const baseDraftRef = useRef("");
  const committedTextRef = useRef("");
  const partialTextRef = useRef("");
  const errorTimerRef = useRef<number | null>(null);

  const showMicError = (message: string) => {
    if (unmountedRef.current) return;
    if (errorTimerRef.current !== null) window.clearTimeout(errorTimerRef.current);
    setMicError(message);
    errorTimerRef.current = window.setTimeout(() => {
      errorTimerRef.current = null;
      if (!unmountedRef.current) setMicError(null);
    }, 5000);
  };

  const clearMicError = () => {
    if (errorTimerRef.current !== null) {
      window.clearTimeout(errorTimerRef.current);
      errorTimerRef.current = null;
    }
    setMicError(null);
  };

  const releaseMedia = () => {
    pcmCaptureRef.current?.stop();
    pcmCaptureRef.current = null;
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
  };

  const stopDictation = async (options: { unmount?: boolean; suppressFallback?: boolean } = {}) => {
    const gen = sessionGenRef.current;
    dictatingRef.current = false;
    if (!options.unmount) setDictating(false);

    const recorder = recorderRef.current;
    recorderRef.current = null;
    const chunks = chunksRef.current;
    chunksRef.current = [];
    const fallbackMime = mimeTypeRef.current;
    const recordedPromise = stopRecorderToBlob(recorder, chunks, fallbackMime);

    releaseMedia();

    const client = scribeRef.current;
    scribeRef.current = null;

    if (options.unmount || options.suppressFallback) {
      acceptingScribeRef.current = false;
      sessionGenRef.current += 1;
      client?.stop();
      return;
    }

    let finalCommitted: string | null = null;
    if (client) {
      if (scribeOpenRef.current && client.healthy) {
        finalCommitted = await client.commit(2000);
      }
      acceptingScribeRef.current = false;
      client.stop();
    } else {
      acceptingScribeRef.current = false;
    }

    if (unmountedRef.current || sessionGenRef.current !== gen) return;

    const committed = finalCommitted && !committedTextRef.current.endsWith(finalCommitted.trim())
      ? joinDictation(committedTextRef.current, finalCommitted)
      : committedTextRef.current;
    const realtimeTranscript = joinDictation(committed, partialTextRef.current).trim();

    if (realtimeTranscript) {
      setDraft(joinDictation(baseDraftRef.current, realtimeTranscript));
      return;
    }

    const recorded = await recordedPromise;
    if (unmountedRef.current || sessionGenRef.current !== gen) return;
    if (!recorded || recorded.blob.size === 0) {
      if (realtimeFailedRef.current) showMicError("ถอดเสียงไม่สำเร็จ ลองใหม่อีกครั้งนะ");
      return;
    }

    setTranscribing(true);
    try {
      const form = new FormData();
      const extension = recorded.mimeType.includes("mp4") ? "m4a" : "webm";
      form.append("file", recorded.blob, `vivian-dictation.${extension}`);
      form.append("language", language);
      const response = await authFetch("/api/stt", {
        method: "POST",
        body: form,
        signal: AbortSignal.timeout(DICTATION_STT_TIMEOUT_MS),
      });
      const data = await response.json().catch(() => null) as { text?: string; error?: string } | null;
      if (unmountedRef.current || sessionGenRef.current !== gen) return;
      if (!response.ok) throw new Error(data?.error ?? `STT failed (${response.status})`);
      const fallbackText = data?.text?.trim() ?? "";
      if (fallbackText) {
        setDraft(joinDictation(baseDraftRef.current, fallbackText));
      } else {
        showMicError("ไม่ได้ยินเสียงพูดเลย ลองพูดใหม่อีกครั้งนะ");
      }
    } catch {
      if (!unmountedRef.current) {
        showMicError("ถอดเสียงไม่สำเร็จ ลองใหม่อีกครั้งนะ");
      }
    } finally {
      if (!unmountedRef.current) setTranscribing(false);
    }
  };

  const startDictation = async () => {
    if (disabled || transcribing || dictatingRef.current) return;
    clearMicError();
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      showMicError("เบราว์เซอร์นี้ไม่รองรับการใช้ไมโครโฟน");
      return;
    }

    const gen = ++sessionGenRef.current;
    dictatingRef.current = true;
    acceptingScribeRef.current = true;
    setDictating(true);
    baseDraftRef.current = draftRef.current;
    committedTextRef.current = "";
    partialTextRef.current = "";
    scribeOpenRef.current = false;
    realtimeFailedRef.current = false;

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
      if (unmountedRef.current || gen !== sessionGenRef.current || !dictatingRef.current) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      streamRef.current = stream;

      const chunks: BlobPart[] = [];
      chunksRef.current = chunks;
      const mimeType = typeof MediaRecorder !== "undefined"
        ? PREFERRED_MIME_TYPES.find((type) => MediaRecorder.isTypeSupported(type))
        : undefined;
      mimeTypeRef.current = mimeType ?? "audio/webm";
      if (typeof MediaRecorder !== "undefined") {
        const recorder = new MediaRecorder(stream, { ...(mimeType ? { mimeType } : {}), audioBitsPerSecond: 128000 });
        recorder.ondataavailable = (event) => {
          if (event.data.size > 0) chunks.push(event.data);
        };
        recorder.start();
        recorderRef.current = recorder;
      }

      const client = new ScribeRealtimeClient({
        language,
        fetchToken: async () => {
          const response = await authFetch("/api/stt/token", {
            method: "POST",
            signal: AbortSignal.timeout(8000),
          });
          const data = await response.json().catch(() => null) as { token?: string; error?: string } | null;
          if (!response.ok || !data?.token) throw new Error(data?.error ?? "Scribe token unavailable");
          return data.token;
        },
        callbacks: {
          onPartial: (text) => {
            if (unmountedRef.current || gen !== sessionGenRef.current || !dictatingRef.current) return;
            partialTextRef.current = text;
            const live = joinDictation(committedTextRef.current, partialTextRef.current);
            setDraft(joinDictation(baseDraftRef.current, live));
          },
          onCommitted: (text) => {
            if (unmountedRef.current || gen !== sessionGenRef.current || !acceptingScribeRef.current) return;
            partialTextRef.current = "";
            committedTextRef.current = joinDictation(committedTextRef.current, text);
            if (dictatingRef.current) {
              setDraft(joinDictation(baseDraftRef.current, committedTextRef.current));
            }
          },
          onStatus: (status) => {
            if (unmountedRef.current || gen !== sessionGenRef.current) return;
            if (status === "open") scribeOpenRef.current = true;
            if (status === "failed") realtimeFailedRef.current = true;
          },
        },
      });
      scribeRef.current = client;
      client.start();

      void startPcmCapture(stream, (pcm) => client.sendAudio(pcm))
        .then((capture) => {
          if (unmountedRef.current || gen !== sessionGenRef.current || !dictatingRef.current || scribeRef.current !== client) {
            capture.stop();
            return;
          }
          pcmCaptureRef.current = capture;
        })
        .catch(() => {
          realtimeFailedRef.current = true;
          client.stop();
          if (scribeRef.current === client) scribeRef.current = null;
        });
    } catch (error) {
      dictatingRef.current = false;
      acceptingScribeRef.current = false;
      setDictating(false);
      releaseMedia();
      recorderRef.current = null;
      chunksRef.current = [];
      const denied = error instanceof DOMException && (error.name === "NotAllowedError" || error.name === "PermissionDeniedError");
      showMicError(denied ? "ยังไม่ได้อนุญาตให้ใช้ไมโครโฟน กรุณาเปิดสิทธิ์ไมค์ก่อนนะ" : "เปิดไมโครโฟนไม่สำเร็จ ลองใหม่อีกครั้งนะ");
    }
  };

  const toggleDictation = () => {
    if (dictatingRef.current) {
      void stopDictation();
    } else {
      void startDictation();
    }
  };

  useEffect(() => {
    unmountedRef.current = false;
    return () => {
      unmountedRef.current = true;
      dictatingRef.current = false;
      acceptingScribeRef.current = false;
      sessionGenRef.current += 1;
      if (errorTimerRef.current !== null) {
        window.clearTimeout(errorTimerRef.current);
        errorTimerRef.current = null;
      }
      pcmCaptureRef.current?.stop();
      pcmCaptureRef.current = null;
      const recorder = recorderRef.current;
      recorderRef.current = null;
      if (recorder && recorder.state !== "inactive") {
        try { recorder.stop(); } catch {}
      }
      chunksRef.current = [];
      streamRef.current?.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
      scribeRef.current?.stop();
      scribeRef.current = null;
    };
  }, []);

  const submit = () => {
    const value = draftRef.current.trim();
    if (!value || disabled || sending) return;
    if (dictatingRef.current) {
      void stopDictation({ suppressFallback: true });
    }
    draftRef.current = "";
    setDraft("");
    onSubmit(value);
  };

  return (
    <>
      {micError && <p className="vs-mic-error" role="alert">{micError}</p>}
      <form
        className={draft.trim() ? "composer-pill is-open has-draft" : "composer-pill is-open"}
        onSubmit={(event) => {
          event.preventDefault();
          if (!imeEnterRef.current) submit();
        }}
      >
        <input
          value={draft}
          enterKeyHint="send"
          onChange={(event) => {
            const next = event.target.value;
            draftRef.current = next;
            setDraft(next);
            if (dictatingRef.current) {
              baseDraftRef.current = next;
              committedTextRef.current = "";
              partialTextRef.current = "";
            }
          }}
          onKeyDown={(event) => {
            if (event.key !== "Enter") return;
            if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) {
              // Let the IME accept its candidate, not this form. Only guard this key event.
              const candidate = Symbol();
              imeEnterRef.current = candidate;
              window.setTimeout(() => { if (imeEnterRef.current === candidate) imeEnterRef.current = null; }, 0);
              return;
            }
            imeEnterRef.current = null;
            if (event.ctrlKey || event.metaKey) {
              event.preventDefault();
              submit();
            }
          }}
          placeholder={dictating ? "กำลังฟัง... พูดได้เลย (ไม่ส่งอัตโนมัติ)" : transcribing ? "กำลังแปลงเสียง..." : placeholder}
          aria-label={placeholder}
          disabled={disabled}
          title="Ctrl + Enter เพื่อส่ง"
        />
        <button
          className={`circle-control${dictating ? " is-recording" : ""}${transcribing ? " is-transcribing" : ""}`}
          type="button"
          onClick={toggleDictation}
          disabled={disabled || transcribing}
          aria-pressed={dictating ? true : undefined}
          aria-busy={transcribing || undefined}
          aria-label={transcribing ? "กำลังแปลงเสียง" : dictating ? "หยุดพิมพ์ด้วยเสียง" : "พิมพ์ด้วยเสียง"}
        >
          {transcribing
            ? <Loader2 size={18} className="animate-spin" aria-hidden="true" />
            : dictating
              ? <Square size={16} aria-hidden="true" />
              : <Mic size={20} aria-hidden="true" />}
        </button>
        <button
          className="send-text"
          type="submit"
          hidden={!draft.trim()}
          disabled={disabled || sending || !draft.trim()}
          onPointerDown={(event) => {
            if (!event.isPrimary || event.button !== 0) return;
            // An explicit press is not the IME accepting a candidate with Enter.
            imeEnterRef.current = null;
            const input = event.currentTarget.ownerDocument.activeElement;
            if (!(input instanceof HTMLInputElement) || !input.form || input.form !== event.currentTarget.form) return;
            draftRef.current = input.value;
            // Keep the IME from moving the composer until the native click submits it.
            if (event.pointerType === "touch" || event.pointerType === "pen") event.preventDefault();
          }} aria-label="ส่งข้อความ" title="ส่ง (Ctrl + Enter)"><ArrowUp size={20} strokeWidth={2.4} aria-hidden="true" /></button>
      </form>
    </>
  );
}

export default function HomeView() {
  return <Shell><HomeChat /></Shell>;
}
