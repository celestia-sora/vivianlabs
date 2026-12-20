"use client";

import { useEffect, useMemo, useRef, useState, type PointerEvent } from "react";
import { useRouter } from "next/navigation";
import { Brain, Cloud, History, Image as ImageIcon, Phone, Pin, Search, Settings, Shirt, SlidersHorizontal, Volume2, X } from "lucide-react";
import { getAuthToken } from "@/lib/auth/fetch";
import Shell, { useShell } from "./shell";
import { hapticFeedback } from "@/lib/haptics";
import { useVivianLocale } from "@/lib/i18n/client";
import { SHELL_MESSAGES } from "@/lib/i18n/shell";
import { SERVICES, type Product } from "@/lib/google-workspace-prod/services";

type PanelKey = "conversations" | "memories" | "character" | "scenes" | "voice" | "status" | "personality";
type CardKey = PanelKey | "call";
const CARDS = [
  { key: "conversations", label: "ประวัติแชต", keywords: "chat history", Icon: History },
  { key: "memories", label: "ความจำ", keywords: "memories", Icon: Brain },
  { key: "character", label: "ตัวละคร", keywords: "character model expression pose", Icon: Shirt },
  { key: "scenes", label: "ฉากหลัง", keywords: "scenes background", Icon: ImageIcon },
  { key: "voice", label: "เสียงพูด", keywords: "voice speech language", Icon: Volume2 },
  { key: "status", label: "สิทธิ์ & พื้นที่", keywords: "plan quota storage", Icon: Cloud },
  { key: "personality", label: "สไตล์การคุย", keywords: "customize personality instructions", Icon: SlidersHorizontal },
  { key: "call", label: "โทรหา Vivian", keywords: "call live", Icon: Phone },
] as const;
const PIN_KEY = "vivian-pinned-cards";
const HOLD_MS = 500;

function MoreView({ tasksPilot, workspacePilots }: { tasksPilot: boolean; workspacePilots: readonly Product[] }) {
  const [hasTasks, setHasTasks] = useState(false);
  const [hasWorkspace, setHasWorkspace] = useState<Product[]>([]);
  useEffect(() => {
    const token=getAuthToken();
    if(!workspacePilots.length || !token) return;
    const signal=new AbortController();
    void Promise.all(workspacePilots.map(async(product)=>{
      try {
        const response=await fetch("/api/google/workspace/"+product+"/available",{method:"POST",headers:{Authorization:"Bearer "+token},cache:"no-store",signal:signal.signal});
        return response.ok && (await response.json()).available===true ? product : null;
      } catch { return null; }
    })).then((results)=>{if(!signal.signal.aborted)setHasWorkspace(results.filter((x)=>x!==null));});
    return ()=>signal.abort();
  },[workspacePilots]);
  useEffect(() => {
    if (!tasksPilot) return;
    const token = getAuthToken();
    if (!token) return;
    const controller = new AbortController();
    void fetch("/api/google/tasks/available", {method:"POST",headers:{Authorization:"Bearer "+token},cache:"no-store",signal:controller.signal})
      .then(r=>r.ok?r.json():null).then(v=>{if(!controller.signal.aborted && v?.available===true)setHasTasks(true);}).catch(()=>{});
    return () => controller.abort();
  }, [tasksPilot]);
  const { t } = useVivianLocale(SHELL_MESSAGES);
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
      .map((card) => ({ ...card, label: t(card.label) }))
      .filter(({ label, keywords }) => !needle || label.toLocaleLowerCase().includes(needle) || keywords.includes(needle))
      .sort((a, b) => Number(pinned.includes(b.key)) - Number(pinned.includes(a.key)));
  }, [pinned, query, t]);

  const visibleWorkspace=hasWorkspace.filter((product)=>workspacePilots.includes(product) && SERVICES[product].name.toLowerCase().includes(query.trim().toLowerCase()));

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
    router.push(`/setting?panel=${key}`);
  }

  function cancelHold() {
    window.clearTimeout(pointer.current?.timer);
    pointer.current = null;
  }

  function startHold(event: PointerEvent<HTMLButtonElement>, key: CardKey) {
    if (!event.isTrusted || event.button !== 0) return;
    cancelHold();
    held.current = null;
    const timer = window.setTimeout(() => { held.current = key; hapticFeedback(); togglePin(key); }, HOLD_MS);
    pointer.current = { timer, x: event.clientX, y: event.clientY };
  }

  return (
    <>
      <div className="vs-more-search-rail">
        <div className="vs-more-search" role="search">
          <Search size={22} aria-hidden="true" />
          <input ref={searchRef} type="search" enterKeyHint="search" aria-label={t("ค้นหาเมนู")} placeholder={t("Search")} value={query} onChange={(event) => setQuery(event.target.value)} />
          {query
            ? <button type="button" aria-label={t("ล้างการค้นหา")} onClick={() => { setQuery(""); searchRef.current?.focus(); }}><X size={21} aria-hidden="true" /></button>
            : <span aria-hidden="true" />}
        </div>
      </div>
      <div className="vs-more">
        <h1 className="sr-only">{t("เครื่องมือ Vivian")}</h1>
        <div className="vs-cards">
          {hasTasks && (!query || "google tasks".includes(query.toLowerCase())) &&
            <button type="button" className="vs-card" onClick={()=>router.push("/integrations/google-tasks")}>
              <span className="vs-card-label">Google Tasks</span><span className="vs-card-icon"><Cloud size={20}/></span>
            </button>}
          {visibleWorkspace.map((product)=><button key={product} type="button" className="vs-card" onClick={()=>router.push(SERVICES[product].page)}>
            <span className="vs-card-label">{SERVICES[product].name}</span><span className="vs-card-icon"><Cloud size={20} aria-hidden="true"/></span>
          </button>)}
          {filteredCards.map(({ key, label, Icon }) => {
            const isPinned = pinned.includes(key);
            return (
              <button
                key={key}
                type="button"
                className={`vs-card${isPinned ? " is-pinned" : ""}`}
                aria-label={label}
                aria-keyshortcuts="P"
                data-haptic-off
                disabled={key === "call" && !canCall}
                onClick={(event) => {
                  // A keyboard activation isn't the trailing click of a long press.
                  if (event.detail === 0) held.current = null;
                  if (event.isTrusted && held.current !== key) hapticFeedback();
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
                    if (event.isTrusted) hapticFeedback();
                    togglePin(key);
                  }
                }}
              >
                <span className="vs-card-label">{label}</span>
                {isPinned && <Pin className="vs-card-pin" size={14} aria-label={t("Pinned")} />}
                <span className="vs-card-icon"><Icon size={20} strokeWidth={2} aria-hidden="true" /></span>
              </button>
            );
          })}
        </div>
        {!filteredCards.length && !visibleWorkspace.length && !(hasTasks && "google tasks".includes(query.toLowerCase())) && <p className="vs-more-empty" role="status">{t("ไม่พบเมนูที่ตรงกับคำค้น")}</p>}
      </div>
    </>
  );
}

const emptyWorkspace:readonly Product[]=[];
export default function MorePage({tasksPilot=false,workspacePilots=emptyWorkspace}: {tasksPilot?:boolean;workspacePilots?:readonly Product[]}) {
  const { t } = useVivianLocale(SHELL_MESSAGES);
  const router = useRouter();
  return <Shell title={<><span className="vs-more-title-mobile">{t("Hold to pin")}</span><span className="vs-more-title-wide">{t("เครื่องมือ")}</span></>} right={<button type="button" className="vs-round" aria-label={t("Settings")} onClick={() => router.push("/setting")}><Settings size={23} aria-hidden="true" /></button>}><MoreView tasksPilot={tasksPilot} workspacePilots={workspacePilots} /></Shell>;
}
