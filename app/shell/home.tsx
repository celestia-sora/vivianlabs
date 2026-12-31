"use client";

import { useCallback, useMemo, useEffect, useRef, useState, type ChangeEvent, type ClipboardEvent, type MouseEvent, type PointerEvent } from "react";
import { ArrowUp, Loader2, Mic, Plus, Square, X } from "lucide-react";
import Image from "next/image";
import { buildDots, detectSegments, dotContext, focusedSegments } from "@/lib/dots";
import { MemoryTools } from "./memory-tools";
import { memoryCommand } from "@/lib/followup";
import { DotBar, DotEditor } from "./dot-bar";
import Shell, { useShell } from "./shell";
import roomMotion from "./conversation-motion.module.css";
import { useChatReadingPosition } from "./use-chat-reading-position";
import { CHAT_PHOTO_ACCEPT, EMPTY_CHAT_DRAFT, chatPhotoErrorText, getChatPhotoMemory, pastedChatPhoto, prepareChatPhoto, type ChatPhoto } from "./chat-photo";
import photoStyles from "./chat-photo.module.css";
import AIMessage from "@/components/ui/smoothui/ai-message";
import { InlineLoading } from "@/app/components/loading-indicators";
import AIArtifact from "@/components/ui/smoothui/ai-artifact";
import { authFetch } from "@/lib/auth/fetch";
import { readChatResponse } from "@/lib/chat-stream";
import { CHAT_CLIENT_TIMEOUT_MS } from "@/lib/chat-deadline";
import { historyMessage, type HistoryMessage } from "@/lib/chat-history";
import { hapticFeedback } from "@/lib/haptics";
import { fetchSavedChatReply } from "@/lib/chat-history-client";
import { chatReplyFailure, chatReplyUnconfirmed, type ChatReplyNotice, type ChatReplyPayload } from "@/lib/chat-reply-notice";
import { startPcmCapture, type PcmCapture } from "@/lib/pcm-capture";
import { ScribeRealtimeClient } from "@/lib/scribe-realtime";
import { useVoicePreferences } from "@/lib/use-voice-preferences";
import { displayAssistantText } from "@/lib/speech";
import type { SpeechLanguage } from "@/lib/voice-preferences";
import { useVivianLocale } from "@/lib/i18n/client";
import { APP_LOCALE_TAGS, translateMessage, type AppLocale } from "@/lib/i18n/locale";
import { ChatConnectorButton, ChatConnectorPane } from "./chat-connectors";
import { connectorIntent, type ConnectorIntent } from "@/lib/chat-connectors";
import { CHAT_MESSAGES } from "@/lib/i18n/chat";
import { SHELL_MESSAGES } from "@/lib/i18n/shell";

interface ChatTurn { focus?: string | null; conversationId: string; userMessageId: string; replyId: string; photo?: ChatPhoto }
interface FailedTurn extends ChatReplyNotice { turn: ChatTurn }

const FENCE = /```(\w*)\n([\s\S]*?)```/g;
function renderText(text: string, appLocale: AppLocale) {
  const parts: React.ReactNode[] = [];
  let last = 0, index = 0;
  for (const match of text.matchAll(FENCE)) {
    if (match.index > last) parts.push(<span key={`t${index}`} className="vs-text">{text.slice(last, match.index)}</span>);
    const code = match[2].trimEnd();
    parts.push(<AIArtifact key={`a${index}`} title={match[1] || translateMessage(appLocale, SHELL_MESSAGES, "code")} code={<pre className="vs-code">{code}</pre>} copyText={code} defaultPane="code" />);
    last = match.index + match[0].length;
    index += 1;
  }
  if (last < text.length) parts.push(<span key="tail" className="vs-text">{text.slice(last)}</span>);
  return parts;
}

function HomeChat() {
  const { history, setBusy, calling, destination, clearSource } = useShell();
  const { locale: appLocale, t } = useVivianLocale(CHAT_MESSAGES);
  const { language } = useVoicePreferences();
  const [photoMemory] = useState(getChatPhotoMemory);
  const [work, setWork] = useState<"reply" | "check" | null>(null);
  const sending = work !== null;
  const [connector,setConnector]=useState<{scope:string;intent:ConnectorIntent;id:string}|null>(null);
  const connectorScope=history.activeConversationId+":"+history.googleConnectors.join(",");
  const closeConnector=useCallback(()=>setConnector(null),[]);
  useEffect(() => {
    queueMicrotask(()=>setConnector(current=>current?.scope===connectorScope?current:null));
  }, [connectorScope]);
  const openConnector=(intent:ConnectorIntent)=>setConnector({scope:connectorScope,intent,id:crypto.randomUUID()});
  const [failure, setFailure] = useState<FailedTurn | null>(null);
  const [recentMessages, setRecentMessages] = useState<{ conversationId: string; sentId?: string; replyId?: string } | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const day = new Intl.DateTimeFormat(APP_LOCALE_TAGS[appLocale], { weekday: "long" }).format(new Date());
  const greeting = t("Happy {day}", { day });
  const prompt = t("วันนี้มีอะไรอยู่ในใจ?");
  const placeholder = t("คุยกับ Vivian");
  const [command, setCommand] = useState<string | null>(null);
  const messages = history.messages;
  const index = useMemo(() => buildDots(history.conversations), [history.conversations]);
  const [selection, setSelection] = useState<{ destination: typeof destination; topic: string | null } | null>(null);
  const selected = selection?.destination === destination ? selection.topic : null;
  const focus = selected && index.topics.has(selected) ? selected : null;
  const source = selection?.destination === destination ? undefined : history.conversations.find(c => c.id === destination.source);
  const visible = focus ? index.rows.filter(row => row.segments.some(s => s.topic === focus))
    : source ? index.rows.filter(row => row.source === source.id) : index.rows;
  const { viewportRef, listRef } = useChatReadingPosition(history.activeConversationId + "/" + (focus ?? source?.id ?? ""), history.ready, visible.length > 0);
  useEffect(() => {
    if (!recentMessages) return;
    const delay = recentMessages.conversationId === history.activeConversationId ? 460 : 0;
    const timer = window.setTimeout(() => {
      setRecentMessages((current) => current === recentMessages ? null : current);
    }, delay);
    return () => window.clearTimeout(timer);
  }, [recentMessages, history.activeConversationId]);
  useEffect(() => () => {
    const current = abortRef.current;
    abortRef.current = null;
    current?.abort();
  }, []);
  useEffect(() => {
    if (!failure?.retryAt) return;
    const timer = window.setTimeout(() => {
      setFailure((current) => current === failure
        ? { ...failure, text: failure.readyText ?? failure.text, retryAt: undefined }
        : current);
    }, Math.max(0, failure.retryAt - Date.now()));
    return () => window.clearTimeout(timer);
  }, [failure]);

  function send(value: string, photo: ChatPhoto | null): boolean {
    const caption = value.trim();
    if ((!caption && !photo) || abortRef.current || !history.ready || !history.activeConversationId || calling) return false;
    if (photo && getChatPhotoMemory() !== photoMemory) return false;
    const forget = !photo && memoryCommand(caption);
    if (forget) { setCommand(forget); return true; }
    const action=photo?null:connectorIntent(caption);
    if(action){openConnector(action);return true;}
    closeConnector();
    const detected = detectSegments(caption);
    const switchTopic = focus && detected.some(s => index.topics.has(s.topic)) &&
      !detected.some(s => s.topic === focus);
    const turn: ChatTurn = {
      focus: switchTopic ? null : focus,
      conversationId: history.activeConversationId,
      userMessageId: crypto.randomUUID(),
      replyId: crypto.randomUUID(),
      ...(photo ? { photo } : {}),
    };
    const text = caption || ((language === "th" || language === "global") ? "[ส่งรูป]" : "[Sent a photo]");
    const outgoing = historyMessage("me", text, turn.userMessageId);
    if (switchTopic) setSelection(null);
    if (turn.focus) outgoing.dots = focusedSegments(text, turn.focus);
    if (source || switchTopic) clearSource();
    const next = [...messages, outgoing];
    if (photo) photoMemory.rememberPhoto(turn.conversationId, turn.userMessageId, { photo, hasCaption: Boolean(caption) });
    setRecentMessages({ conversationId: turn.conversationId, sentId: turn.userMessageId });
    history.setMessages(next);
    void requestReply(turn, next);
    return true;
  }

  async function requestReply(turn: ChatTurn, context: HistoryMessage[], checkOnly = false) {
    if (abortRef.current || (turn.photo && getChatPhotoMemory() !== photoMemory)) return;
    const { conversationId, userMessageId, replyId } = turn;
    const abort = new AbortController();
    abortRef.current = abort;
    setWork(checkOnly ? "check" : "reply");
    setBusy(true);
    setFailure(null);
    const timer = window.setTimeout(() => abort.abort(), CHAT_CLIENT_TIMEOUT_MS);
    try {
      let reply: HistoryMessage | null;
      if (checkOnly) {
        reply = await fetchSavedChatReply(conversationId, replyId, abort.signal);
        if (abortRef.current !== abort) return;
        if (!reply) {
          setFailure({ turn, action: "check", text: t("ยังไม่เจอคำตอบเดิม รอสักครู่แล้วเช็กอีกครั้งได้โดยไม่ต้องส่งซ้ำ") });
          return;
        }
      } else {
        const response = await authFetch("/api/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json", Accept: "application/x-ndjson" },
          signal: abort.signal,
          body: JSON.stringify({
            mode: "chat",
            conversationId,
            conversationCreate: !history.isCloudConversation(conversationId),
            conversationTitle: history.conversations.find((item) => item.id === conversationId)?.title ?? (context.at(-1)?.text.slice(0, 42) || "Daily Talk"),
            userMessageId,
            assistantMessageId: replyId,
            dotFocus: turn.focus ?? undefined,
            messages: dotContext(index.rows, context.at(-1)!, turn.focus ?? null).map((item) => ({ role: item.from === "me" ? "user" : "assistant", content: item.text })),
            image: turn.photo?.src,
            character: "Miss",
            language,
            streamAudio: false,
            turnId: replyId,
          }),
        });
        const { data, ok } = turn.photo && response.status === 413
          ? { data: { code: "CHAT_REQUEST_TOO_LARGE" } as ChatReplyPayload, ok: false }
          : await readChatResponse<ChatReplyPayload>(response, () => {});
        if (abortRef.current !== abort) return;
        if (!ok || !data?.text?.trim()) {
          if (turn.photo && (data?.code === "CHAT_IMAGE_INVALID" || data?.code === "CHAT_REQUEST_TOO_LARGE" || response.status === 413)) {
            setFailure({ turn, action: null, text: t("Vivian เปิดรูปนี้ไม่ได้ ลองเลือกรูปอื่นหรือรูปที่เล็กกว่านะ") });
            return;
          }
          setFailure({ turn, ...chatReplyFailure(data, response.status, response.headers.get("Retry-After"), appLocale, Date.now()) });
          return;
        }
        reply = { id: replyId, from: "vivian", text: data.text, timestamp: new Date().toISOString(), synced: data.historySaved === true };
      }
      const received = reply;
      setRecentMessages((current) => ({ conversationId, sentId: current?.conversationId === conversationId ? current.sentId : undefined, replyId }));
      history.setMessages((current) => current.at(-1)?.id !== userMessageId || current.some((item) => item.id === replyId) ? current : [...current, received]);
    } catch {
      if (abortRef.current === abort) setFailure({ turn, ...chatReplyUnconfirmed(appLocale) });
    } finally {
      window.clearTimeout(timer);
      if (abortRef.current === abort) {
        abortRef.current = null;
        setWork(null);
        setBusy(false);
      }
    }
  }

  const empty = visible.length === 0;
  const fresh = recentMessages?.conversationId === history.activeConversationId ? recentMessages : null;
  const visibleFailure = failure?.turn.conversationId === history.activeConversationId && failure.turn.userMessageId === messages.at(-1)?.id ? failure : null;
  const typing = work === "check"
    ? (t("กำลังเช็กคำตอบเดิม…"))
    : (t("Vivian กำลังพิมพ์…"));
  return (
    <>
      {history.ready && <MemoryTools key={command??""} command={command} close={()=>setCommand(null)}
        disabled={sending || calling} refresh={history.reviseHistory}/>}
      {!empty && <DotBar index={index} focus={focus} source={source?.title} disabled={sending || calling}
        choose={topic => setSelection({ destination, topic })} />}
      <div ref={viewportRef} className={`vs-chat ${roomMotion.chatTimeline}${empty ? " is-empty" : ""}`} role="log" aria-live="polite">
        {empty && !history.ready ? <InlineLoading label={t("กำลังเปิดประวัติแชต…")} /> : empty ? (
          <div className="vs-greeting"><h1>{greeting}</h1><p>{prompt}</p></div>
        ) : (
          <ul ref={listRef} className="vs-messages">
            {visible.map((row) => {
              const item = row.message;
              const isUser = item.from === "me";
              const attachment = isUser ? photoMemory.photo(row.source, item.id) : undefined;
              const text = isUser ? attachment?.hasCaption === false ? "" : item.text : displayAssistantText(item.text);
              if (!isUser && !text.trim()) return null;
              return (
                <li key={row.source + item.id} data-chat-message-id={item.id} data-fresh-chat-message={fresh && (fresh.sentId === item.id || fresh.replyId === item.id) ? "" : undefined}>
                  {isUser && <DotEditor row={row} onSave={history.setDots} disabled={sending || calling} />}
                  <AIMessage from={isUser ? "user" : "assistant"} className={isUser ? "vs-message-user" : "vs-message-vivian"} copyText={text}>
                    {attachment && <Image unoptimized className={photoStyles.sentImage} data-chat-photo-sent src={attachment.photo.src}
                      width={attachment.photo.width} height={attachment.photo.height} alt={t("รูปที่ส่งในแชต")} />}
                    {attachment && text ? <div className={photoStyles.sentCaption}>{renderText(text, appLocale)}</div> : renderText(text, appLocale)}
                  </AIMessage>
                </li>
              );
            })}
            {sending && <li aria-hidden="true"><InlineLoading label={typing} className="vivian-chat-typing" announce={false} /></li>}
            {visibleFailure && <li className="vs-error">
              <div role="alert">{visibleFailure.text}</div>
              {visibleFailure.action && <button
                type="button"
                className="vs-reply-action"
                disabled={sending || calling || Boolean(visibleFailure.retryAt)}
                onClick={() => {
                  if (visibleFailure.retryAt || abortRef.current || calling || !history.ready) return;
                  void requestReply(visibleFailure.turn, messages, visibleFailure.action === "check");
                }}
              >{visibleFailure.action === "check" ? (t("เช็กคำตอบเดิม")) : (t("ลองตอบใหม่"))}</button>}
            </li>}
          </ul>
        )}
      </div>
      <p className="sr-only" role="status">{sending ? typing : ""}</p>
      <div className={`vs-composer ${roomMotion.chatComposer}`}>
        {connector?.scope===connectorScope ?
          <ChatConnectorPane key={connector.id} intent={connector.intent} eligible={history.googleConnectors} onClose={closeConnector}/> :
          history.googleConnectors.length>0 && <ChatConnectorButton disabled={sending || calling || !history.ready} onClick={()=>openConnector({kind:"choose"})}/>}
        <HomeComposer
          key={history.activeConversationId}
          conversationId={history.activeConversationId}
          photoMemory={photoMemory}
          placeholder={placeholder}
          language={language}
          disabled={!history.ready || calling}
          sending={sending}
          onSubmit={send}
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
  conversationId,
  photoMemory,
  placeholder,
  language,
  disabled,
  sending,
  onSubmit,
}: {
  conversationId: string;
  photoMemory: ReturnType<typeof getChatPhotoMemory>;
  placeholder: string;
  language: SpeechLanguage;
  disabled: boolean;
  sending: boolean;
  onSubmit: (value: string, photo: ChatPhoto | null) => boolean;
}) {
  const [chatDraft, setChatDraft] = useState(() => photoMemory.draft(conversationId));
  const { text: draft, photo } = chatDraft;
  const [photoPending, setPhotoPending] = useState(false);
  const [photoError, setPhotoError] = useState<string | null>(null);
  const photoInputRef = useRef<HTMLInputElement>(null);
  const photoButtonRef = useRef<HTMLButtonElement>(null);
  const touchPressRef = useRef<{ action: "photo" | "send"; pointerId: number; x: number; y: number } | null>(null);
  const touchClickGuard = useRef<{ action: "photo" | "send"; until: number } | null>(null);
  const photoGeneration = useRef(0);
  const photoPendingRef = useRef(false);
  const photoRef = useRef(photo);
  const { locale: appLocale, t } = useVivianLocale(CHAT_MESSAGES);
  const [dictating, setDictating] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [micError, setMicError] = useState<string | null>(null);
  const { setMicBusy } = useShell();
  useEffect(() => { setMicBusy(dictating || transcribing); }, [dictating, setMicBusy, transcribing]);
  useEffect(() => () => setMicBusy(false), [setMicBusy]);

  const draftRef = useRef(draft);
  const imeEnterRef = useRef<symbol | null>(null);
  const dictatingRef = useRef(false);
  const acceptingScribeRef = useRef(false);
  const unmountedRef = useRef(false);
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

  function updateDraft(next: typeof EMPTY_CHAT_DRAFT) {
    draftRef.current = next.text;
    photoRef.current = next.photo;
    photoMemory.rememberDraft(conversationId, next);
    setChatDraft(next);
  }
  function setDraft(value: string) {
    updateDraft({ text: value, photo: photoRef.current });
  }

  function selectPhoto(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (file && !disabled && !sending && getChatPhotoMemory() === photoMemory) void attachPhoto(file);
  }

  function pastePhoto(event: ClipboardEvent<HTMLInputElement>) {
    if (!event.clipboardData || event.defaultPrevented || disabled || sending || getChatPhotoMemory() !== photoMemory) return;
    const file = pastedChatPhoto(event.clipboardData);
    if (!file) return;
    // Claim only a real image. In a mixed payload, keep the existing caption
    // rather than replacing it with a copied website's URL or HTML fallback.
    event.preventDefault();
    draftRef.current = event.currentTarget.value;
    void attachPhoto(file);
  }

  async function attachPhoto(file: File) {
    const generation = ++photoGeneration.current;
    photoPendingRef.current = true;
    setPhotoPending(true);
    setPhotoError(null);
    try {
      const prepared = await prepareChatPhoto(file);
      if (!unmountedRef.current && generation === photoGeneration.current && getChatPhotoMemory() === photoMemory) {
        updateDraft({ text: draftRef.current, photo: prepared });
      }
    } catch (error) {
      if (!unmountedRef.current && generation === photoGeneration.current) setPhotoError(chatPhotoErrorText(error, appLocale));
    } finally {
      if (!unmountedRef.current && generation === photoGeneration.current) {
        photoPendingRef.current = false;
        setPhotoPending(false);
      }
    }
  }

  function removePhoto() {
    photoGeneration.current += 1;
    photoPendingRef.current = false;
    setPhotoPending(false);
    setPhotoError(null);
    updateDraft({ text: draftRef.current, photo: null });
    photoButtonRef.current?.focus({ preventScroll: true });
  }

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
    if ((!value && !photoRef.current) || disabled || sending || photoPendingRef.current) return;
    if (!onSubmit(value, photoRef.current)) return;
    if (dictatingRef.current) {
      void stopDictation({ suppressFallback: true });
    }
    updateDraft(EMPTY_CHAT_DRAFT);
    setPhotoError(null);
  };

  function startComposerPress(event: PointerEvent<HTMLButtonElement>, action: "photo" | "send") {
    if (!event.isPrimary || event.button !== 0) return;
    imeEnterRef.current = null;
    touchClickGuard.current = null;
    const input = event.currentTarget.ownerDocument.activeElement;
    if (!(input instanceof HTMLInputElement) || !input.form || input.form !== event.currentTarget.form) return;
    draftRef.current = input.value;
    if (event.pointerType !== "touch" && event.pointerType !== "pen") return;
    // Keep the IME from shifting the rail before a touch is released.
    event.preventDefault();
    touchPressRef.current = { action, pointerId: event.pointerId, x: event.clientX, y: event.clientY };
  }

  function openPhotoPicker(event: MouseEvent<HTMLButtonElement> | PointerEvent<HTMLButtonElement>) {
    if (!photoInputRef.current || disabled || sending || photoPendingRef.current) return;
    if (event.nativeEvent.isTrusted) hapticFeedback();
    photoInputRef.current.click();
  }

  function endComposerPress(event: PointerEvent<HTMLButtonElement>, action: "photo" | "send") {
    const press = touchPressRef.current;
    if (!press || press.action !== action || press.pointerId !== event.pointerId) return;
    touchPressRef.current = null;
    // Safari can suppress the compatibility click after cancelled pointerdown.
    // A trusted release can activate once without relying on that click.
    touchClickGuard.current = { action, until: performance.now() + 600 };
    if (Math.hypot(event.clientX - press.x, event.clientY - press.y) > 10) return;
    if (action === "photo") {
      openPhotoPicker(event);
    } else {
      if (event.nativeEvent.isTrusted) {
        // Chromium may post touch activation just after dispatching pointerup.
        if (navigator.userActivation && !navigator.userActivation.hasBeenActive) {
          window.requestAnimationFrame(() => hapticFeedback());
        } else {
          hapticFeedback();
        }
      }
      submit();
    }
  }

  function cancelComposerPress(event: PointerEvent<HTMLButtonElement>) {
    if (touchPressRef.current?.pointerId === event.pointerId) touchPressRef.current = null;
  }

  function handledTouchClick(event: MouseEvent<HTMLButtonElement>, action: "photo" | "send") {
    const native = event.nativeEvent;
    const physicalClick = event.detail > 0 || ("pointerType" in native && Boolean(native.pointerType));
    const guard = touchClickGuard.current;
    return physicalClick && guard?.action === action && performance.now() < guard.until;
  }

  const readyToSend = Boolean(draft.trim() || photo);
  return (
    <>
      {micError && <p className="vs-mic-error" role="alert">{t(micError)}</p>}
      {photoError && <p className="vs-mic-error" role="alert">{photoError}</p>}
      {(photo || photoPending) && <div className={photoStyles.preview} data-chat-photo-draft>
        {photo ? <Image unoptimized className={photoStyles.previewImage} src={photo.src} width={46} height={46} alt={t("ตัวอย่างรูปแนบ")} />
          : <span className={photoStyles.previewLoading} aria-hidden="true"><Loader2 size={20} className="animate-spin motion-reduce:animate-none" /></span>}
        <span className={photoStyles.previewLabel}>
          <span role="status">{photoPending ? (t("กำลังเตรียมรูป…")) : (t("แนบรูปแล้ว"))}</span>
          <small>{t("ตัวอย่างรูปอยู่ในแท็บนี้ชั่วคราว")}</small>
        </span>
        <button className={photoStyles.remove} type="button" aria-label={t("เอารูปออก")} onClick={removePhoto}><X size={19} aria-hidden="true" /></button>
      </div>}
      <input hidden data-chat-photo-input ref={photoInputRef} type="file" accept={CHAT_PHOTO_ACCEPT} tabIndex={-1} onChange={selectPhoto} />
      <form
        className={`composer-pill is-open ${photoStyles.composer}${readyToSend ? " has-draft" : ""}`}
        onSubmit={(event) => {
          event.preventDefault();
          if (!imeEnterRef.current) submit();
        }}
      >
        <button ref={photoButtonRef} type="button" className="circle-control" disabled={disabled || sending || photoPending}
          data-haptic-off onPointerDown={(event) => startComposerPress(event, "photo")} onPointerUp={(event) => endComposerPress(event, "photo")}
          onPointerCancel={cancelComposerPress} onClick={(event) => { if (!handledTouchClick(event, "photo")) openPhotoPicker(event); }}
          aria-label={t("แนบรูป")} title={t("แนบรูป")}><Plus size={22} aria-hidden="true" /></button>
        <input
          value={draft}
          enterKeyHint="send"
          onPaste={pastePhoto}
          onChange={(event) => {
            const next = event.target.value;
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
          placeholder={dictating ? t("กำลังฟัง... พูดได้เลย (ไม่ส่งอัตโนมัติ)") : transcribing ? t("กำลังแปลงเสียง...") : placeholder}
          aria-label={placeholder}
          disabled={disabled}
          title={t("Ctrl + Enter เพื่อส่ง")}
        />
        <button
          className={`circle-control${dictating ? " is-recording" : ""}${transcribing ? " is-transcribing" : ""}`}
          type="button"
          onClick={toggleDictation}
          disabled={disabled || transcribing}
          aria-pressed={dictating ? true : undefined}
          aria-busy={transcribing || undefined}
          aria-label={transcribing ? t("กำลังแปลงเสียง") : dictating ? t("หยุดพิมพ์ด้วยเสียง") : t("พิมพ์ด้วยเสียง")}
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
          hidden={!readyToSend}
          disabled={disabled || sending || photoPending || !readyToSend}
          data-haptic-off onPointerDown={(event) => startComposerPress(event, "send")} onPointerUp={(event) => endComposerPress(event, "send")}
          onPointerCancel={cancelComposerPress} onClick={(event) => {
            if (handledTouchClick(event, "send")) { event.preventDefault(); return; }
            if (event.nativeEvent.isTrusted) hapticFeedback();
          }} aria-label={photo && !draft.trim() ? (t("ส่งรูป")) : t("ส่งข้อความ")} title={t("ส่ง (Ctrl + Enter)")}><ArrowUp size={20} strokeWidth={2.4} aria-hidden="true" /></button>
      </form>
    </>
  );
}

export default function HomeView() {
  return <Shell><HomeChat /></Shell>;
}
