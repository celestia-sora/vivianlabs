"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowUp, AudioLines, Mic } from "lucide-react";
import Shell, { useShell } from "./shell";
import AIMessage from "@/components/ui/smoothui/ai-message";
import AIReasoning from "@/components/ui/smoothui/ai-reasoning";
import AIArtifact from "@/components/ui/smoothui/ai-artifact";
import { authFetch } from "@/lib/auth/fetch";
import { readChatResponse } from "@/lib/chat-stream";
import { historyMessage } from "@/lib/chat-history";
import { useVoicePreferences } from "@/lib/use-voice-preferences";

const DAYS_EN = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const DAYS_TH = ["อาทิตย์", "จันทร์", "อังคาร", "พุธ", "พฤหัสบดี", "ศุกร์", "เสาร์"];
const CHAT_TIMEOUT_MS = 35000;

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
  const { history, setBusy } = useShell();
  const { language } = useVoicePreferences();
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const thai = language === "th" || language === "global";
  const day = new Date().getDay();
  const greeting = thai ? `สุขสันต์วัน${DAYS_TH[day]}` : `Happy ${DAYS_EN[day]}`;
  const prompt = thai ? "วันนี้มีอะไรอยู่ในใจ?" : "What's on your mind today?";
  const placeholder = thai ? "คุยกับ Vivian" : "Ask Vivian";
  const messages = history.messages;
  const lastId = messages.length ? messages[messages.length - 1].id : "";
  useEffect(() => { endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" }); }, [lastId, sending]);
  useEffect(() => () => abortRef.current?.abort(), []);

  async function send(value: string) {
    const text = value.trim();
    if (!text || sending || !history.ready) return;
    const userMessage = historyMessage("me", text);
    const next = [...messages, userMessage];
    const conversationId = history.activeConversationId;
    const replyId = crypto.randomUUID();
    history.setMessages(next);
    setSending(true); setBusy(true); setError(null);
    const abort = new AbortController();
    abortRef.current = abort;
    const timer = window.setTimeout(() => abort.abort(), CHAT_TIMEOUT_MS);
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
      if (!ok || !data?.text) throw new Error(data?.code ?? data?.error ?? "Chat request failed");
      history.setMessages((current) => [...current, historyMessage("vivian", data.text!, replyId)]);
    } catch (caught) {
      if (abort.signal.aborted && abortRef.current !== abort) return;
      const code = caught instanceof Error ? caught.message : "";
      const notice = code.includes("RATE_LIMITED") ? (thai ? "รัวแชตเกินไปแล้ว พักแป๊บนะ" : "Too many messages, take a short break.")
        : code === "QUOTA_EXCEEDED" ? (thai ? "โควตาข้อความวันนี้หมดแล้ว ดูแพ็กเกจที่หน้า More" : "Chat quota reached. See your plan in More.")
        : (thai ? "ส่งไม่สำเร็จ ลองใหม่อีกครั้งนะ" : "Could not send. Please try again.");
      setError(notice);
    } finally {
      window.clearTimeout(timer);
      if (abortRef.current === abort) abortRef.current = null;
      setSending(false); setBusy(false);
    }
  }

  const empty = useMemo(() => messages.length === 0, [messages.length]);
  return (
    <>
      <div className={`vs-chat ${empty ? "is-empty" : ""}`} role="log" aria-live="polite">
        {empty ? (
          <div className="vs-greeting"><h1>{greeting}</h1><p>{prompt}</p></div>
        ) : (
          <ul className="vs-messages">
            {messages.map((item) => (
              <li key={item.id}>
                <AIMessage from={item.from === "me" ? "user" : "assistant"} copyText={item.text}>{renderText(item.text)}</AIMessage>
              </li>
            ))}
            {sending && (
              <li><AIMessage from="assistant" bubble={false}><AIReasoning isStreaming defaultOpen>{thai ? "Vivian กำลังนึกคำอยู่..." : "Vivian is thinking..."}</AIReasoning></AIMessage></li>
            )}
            {error && <li className="vs-error" role="alert">{error}</li>}
          </ul>
        )}
        <div ref={endRef} />
      </div>
      <div className="vs-composer">
        <HomeComposer
          placeholder={placeholder}
          disabled={!history.ready}
          sending={sending}
          onSubmit={(value) => void send(value)}
        />
      </div>
    </>
  );
}

function HomeComposer({ placeholder, disabled, sending, onSubmit }: { placeholder: string; disabled: boolean; sending: boolean; onSubmit: (value: string) => void }) {
  const router = useRouter();
  const [draft, setDraft] = useState("");
  const submit = () => {
    const value = draft.trim();
    if (!value || disabled || sending) return;
    setDraft("");
    onSubmit(value);
  };
  return (
    <form
      className="composer-pill is-open"
      onSubmit={(event) => { event.preventDefault(); submit(); }}
    >
      <input
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
            event.preventDefault();
            submit();
          }
        }}
        placeholder={placeholder}
        aria-label={placeholder}
        disabled={disabled}
        title="Ctrl + Enter เพื่อส่ง"
      />
      <button className="circle-control" type="button" onClick={() => router.push("/companion?call=1")} aria-label="คุยด้วยเสียงกับ Vivian"><Mic size={20} aria-hidden="true" /></button>
      <button className="send-text" type="submit" disabled={disabled || sending || !draft.trim()} aria-label="ส่งข้อความ" title="ส่ง (Ctrl + Enter)"><ArrowUp size={20} strokeWidth={2.4} aria-hidden="true" /></button>
    </form>
  );
}

function CallButton() {
  const router = useRouter();
  return <button type="button" className="vs-round" aria-label="Voice call" onClick={() => router.push("/companion?call=1")}><AudioLines size={22} aria-hidden="true" /></button>;
}

export default function HomeView() {
  return <Shell right={<CallButton />}><HomeChat /></Shell>;
}
