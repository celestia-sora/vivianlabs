"use client";

import { useEffect, useMemo, useRef, useState, type PointerEvent } from "react";
import { useRouter } from "next/navigation";
import { Brain, Cloud, History, Image as ImageIcon, Phone, Pin, Search, Settings, Shirt, SlidersHorizontal, Volume2, X } from "lucide-react";
import Shell, { useShell } from "./shell";

type PanelKey = "conversations" | "memories" | "character" | "scenes" | "voice" | "status" | "personality";
type CardKey = PanelKey | "call";
const CARDS = [
  { key: "conversations", label: "ประวัติแชต", keywords: "chat history", Icon: History, color: "#6548c3", background: "#eee9ff" },
  { key: "memories", label: "ความจำ", keywords: "memories", Icon: Brain, color: "#b94378", background: "#ffeaf2" },
  { key: "character", label: "ตัวละคร", keywords: "character model expression pose", Icon: Shirt, color: "#7944af", background: "#f4eaff" },
  { key: "scenes", label: "ฉากหลัง", keywords: "scenes background", Icon: ImageIcon, color: "#086dad", background: "#e4f4ff" },
  { key: "voice", label: "เสียงพูด", keywords: "voice speech language", Icon: Volume2, color: "#90610a", background: "#fff2d7" },
  { key: "status", label: "สิทธิ์ & พื้นที่", keywords: "plan quota storage", Icon: Cloud, color: "#087c61", background: "#e1f7ef" },
  { key: "personality", label: "สไตล์การคุย", keywords: "customize personality instructions", Icon: SlidersHorizontal, color: "#7944af", background: "#f4eaff" },
  { key: "call", label: "โทรหา Vivian", keywords: "call live", Icon: Phone, color: "#0873a5", background: "#dff5ff" },
] as const;
const PIN_KEY = "vivian-pinned-cards";
const HOLD_MS = 500;

function MoreView() {
  const router = useRouter();
  const { canCall, startCall } = useShell();
  const [pinned, setPinned] = useState<CardKey[]>([]);
  const [query, setQuery] = useState("");
  const searchRef = useRef<HTMLInputElement>(null);
  const pointer = useRef<{ timer: number; x: number; y: number } | null>(null);
  const held = useRef<CardKey | null>(null);

  useEffect(() => {
    queueMicrotask(() => {
      try {
        const raw = JSON.parse(window.localStorage.getItem(PIN_KEY) ?? "[]");
        if (Array.isArray(raw)) setPinned(raw.filter((id): id is CardKey => CARDS.some((card) => card.key === id)));
      } catch { /* optional storage */ }
    });
    return () => window.clearTimeout(pointer.current?.timer);
  }, []);

  const filteredCards = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase();
    return CARDS
      .filter(({ label, keywords }) => !needle || label.toLocaleLowerCase().includes(needle) || keywords.includes(needle))
      .sort((a, b) => Number(pinned.includes(b.key)) - Number(pinned.includes(a.key)));
  }, [pinned, query]);

  function togglePin(key: CardKey) {
    const next = pinned.includes(key) ? pinned.filter((id) => id !== key) : [...pinned, key];
    setPinned(next);
    try { window.localStorage.setItem(PIN_KEY, JSON.stringify(next)); } catch { /* optional storage */ }
  }

  function activate(key: CardKey) {
    if (held.current === key) {
      held.current = null;
      return;
    }
    if (key === "call") { startCall(); return; }
    if (key === "personality") { router.push("/setting?section=personality"); return; }
    if (key === "character" || key === "scenes") {
      router.push(`/companion?panel=${key}`);
      return;
    }
    router.push(`/setting?panel=${key}`);
  }

  function cancelHold() {
    window.clearTimeout(pointer.current?.timer);
    pointer.current = null;
  }

  function startHold(event: PointerEvent<HTMLButtonElement>, key: CardKey) {
    if (event.button !== 0) return;
    cancelHold();
    held.current = null;
    const timer = window.setTimeout(() => { held.current = key; togglePin(key); }, HOLD_MS);
    pointer.current = { timer, x: event.clientX, y: event.clientY };
  }

  return (
    <>
      <div className="vs-more">
        <h1 className="sr-only">More</h1>
        <div className="vs-cards">
          {filteredCards.map(({ key, label, Icon, color, background }) => {
            const isPinned = pinned.includes(key);
            return (
              <button
                key={key}
                type="button"
                className={`vs-card${isPinned ? " is-pinned" : ""}`}
                aria-label={label}
                aria-keyshortcuts="P"
                disabled={key === "call" && !canCall}
                onClick={(event) => {
                  // A keyboard activation isn't the trailing click of a long press.
                  if (event.detail === 0) held.current = null;
                  activate(key);
                }}
                onPointerDown={(event) => startHold(event, key)}
                onPointerMove={(event) => {
                  if (pointer.current && Math.hypot(event.clientX - pointer.current.x, event.clientY - pointer.current.y) > 10) cancelHold();
                }}
                onPointerUp={cancelHold}
                onPointerLeave={cancelHold}
                onPointerCancel={cancelHold}
                onContextMenu={(event) => event.preventDefault()}
                onKeyDown={(event) => {
                  if (!event.repeat && !event.altKey && !event.ctrlKey && !event.metaKey && event.key.toLowerCase() === "p") {
                    event.preventDefault();
                    held.current = null;
                    togglePin(key);
                  }
                }}
              >
                <span className="vs-card-label">{label}</span>
                {isPinned && <Pin className="vs-card-pin" size={14} aria-label="Pinned" />}
                <span className="vs-card-icon" style={{ color, backgroundColor: background }}><Icon size={20} strokeWidth={2} aria-hidden="true" /></span>
              </button>
            );
          })}
        </div>
        {!filteredCards.length && <p className="vs-more-empty" role="status">ไม่พบเมนูที่ตรงกับคำค้น</p>}
      </div>
      <div className="vs-more-search-rail">
        <div className="vs-more-search" role="search">
          <Search size={22} aria-hidden="true" />
          <input ref={searchRef} type="search" enterKeyHint="search" aria-label="ค้นหาเมนู" placeholder="Search" value={query} onChange={(event) => setQuery(event.target.value)} />
          {query
            ? <button type="button" aria-label="ล้างการค้นหา" onClick={() => { setQuery(""); searchRef.current?.focus(); }}><X size={21} aria-hidden="true" /></button>
            : <span aria-hidden="true" />}
        </div>
      </div>
    </>
  );
}

export default function MorePage() {
  const router = useRouter();
  return <Shell title="Hold to pin" right={<button type="button" className="vs-round" aria-label="Settings" onClick={() => router.push("/setting")}><Settings size={23} aria-hidden="true" /></button>}><MoreView /></Shell>;
}
