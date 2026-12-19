"use client";

import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from "react";
import { usePathname, useRouter } from "next/navigation";
import dynamic from "next/dynamic";
import Image from "next/image";
import { AudioLines, Grid2X2, Menu, MessageCircle, MessageCircleHeart, Phone, Pin, Search, Settings, SquarePen, X } from "lucide-react";
import { getAuthToken } from "@/lib/auth/fetch";
import { useConversationHistory } from "@/lib/use-conversation-history";
import { HISTORY_ACTIVE_KEY } from "@/lib/chat-history";
import { InlineLoading, LoadingPage } from "../components/loading-indicators";

type History = ReturnType<typeof useConversationHistory>;
interface ShellValue {
  history: History;
  calling: boolean;
  canCall: boolean;
  startCall: () => void;
  setMicBusy: (busy: boolean) => void;
  setBusy: (busy: boolean) => void;
}
const ShellContext = createContext<ShellValue | null>(null);
export function useShell(): ShellValue {
  const value = useContext(ShellContext);
  if (!value) throw new Error("useShell must be used inside <Shell>");
  return value;
}

const PINNED_KEY = "vivian-pinned-chats";
const CHAT_DESTINATION_KEY = "vivian-chat-destination";
const NEW_CHAT = "new";
const EmbeddedCall = dynamic(() => import("../companion"), {
  ssr: false,
  loading: () => null,
});
const TABS = [
  { href: "/chat", label: "Chat", Icon: MessageCircle },
  { href: "/companion", label: "Companion", Icon: MessageCircleHeart },
  { href: "/more", label: "More", Icon: Grid2X2 },
] as const;

function isCurrentTab(pathname: string, href: (typeof TABS)[number]["href"]): boolean {
  return pathname === href || (href === "/more" && pathname === "/setting");
}

// The rail remounts across route entry points. Pass only the previous slot
// for the next click, not a page snapshot or any persistent navigation state.
let pendingTabGlide: { from: number; to: (typeof TABS)[number]["href"]; startedAt: number; keyboard: boolean } | undefined;

export function BottomTabs({ className = "", inert }: { className?: string; inert?: boolean }) {
  const pathname = usePathname();
  const router = useRouter();
  const activeIndex = TABS.findIndex(({ href }) => isCurrentTab(pathname, href));
  const puckRef = useRef<HTMLSpanElement>(null);

  useLayoutEffect(() => {
    const movement = pendingTabGlide;
    if (!movement || pathname !== movement.to) return;
    pendingTabGlide = undefined;
    const puck = puckRef.current;
    if (!puck || activeIndex < 0 || performance.now() - movement.startedAt > 2500) return;
    // Route mount must not strand a keyboard user or take focus from an open dialog.
    if (movement.keyboard && document.activeElement === document.body) {
      puck.parentElement?.querySelector<HTMLButtonElement>('[aria-current="page"]')?.focus({ preventScroll: true });
    }
    if (movement.from === activeIndex || window.matchMedia("(prefers-reduced-motion: reduce)").matches || typeof puck.animate !== "function") return;
    const tokens = getComputedStyle(puck);
    const timing = tokens.getPropertyValue("--vs-motion-settle").trim();
    const duration = Number.parseFloat(timing) * (timing.endsWith("ms") ? 1 : 1000);
    if (!(duration > 0)) return;
    const shift = (slot: number) => "translateX(calc(" + slot + " * var(--vs-tab-sign, 1) * (var(--vs-tab-width) + var(--vs-tab-gap))))";
    const animation = puck.animate(
      [{ transform: shift(movement.from) }, { transform: shift(activeIndex) }],
      { duration, easing: tokens.getPropertyValue("--vs-ease-arrive").trim() },
    );
    return () => animation.cancel();
  }, [activeIndex, pathname]);

  return (
    <nav className={`vs-tabs ${className}`} aria-label="Main" inert={inert}>
      <div className="vs-tab-track" style={{ "--vs-current-tab": activeIndex } as CSSProperties}>
        {activeIndex >= 0 && <span ref={puckRef} className="vs-tab-puck" aria-hidden="true" />}
        {TABS.map(({ href, label, Icon }, index) => {
          const active = activeIndex === index;
          return (
            <button key={href} type="button" className={`vs-tab ${active ? "is-active" : ""}`} aria-label={label} title={label} aria-current={active ? "page" : undefined} onClick={(event) => {
              if (href === pathname) return;
              const keyboard = event.detail === 0 && event.currentTarget.matches(":focus-visible");
              pendingTabGlide = activeIndex >= 0 && (!active || keyboard) ? { from: activeIndex, to: href, startedAt: performance.now(), keyboard } : undefined;
              router.push(href);
            }}>
              <Icon size={25} strokeWidth={active ? 2.35 : 1.85} aria-hidden="true" />
              <span className="vs-tab-label" aria-hidden="true">{label}</span>
            </button>
          );
        })}
      </div>
    </nav>
  );
}

/** A drawer opened from another route hands the requested thread off to Chat. */
export function useChatDestination(history: History, busy: boolean, consumePending = false) {
  const pathname = usePathname();
  const router = useRouter();
  const { ready, conversations, setActiveConversationId, setMessages } = history;
  const applyDestination = useCallback((destination: string): boolean => {
    const thread = destination === NEW_CHAT ? null : conversations.find((item) => item.id === destination);
    if (!thread && destination !== NEW_CHAT) return false;
    const id = thread?.id ?? crypto.randomUUID();
    try { window.localStorage.setItem(HISTORY_ACTIVE_KEY, id); } catch { /* optional storage */ }
    setActiveConversationId(id);
    setMessages(thread?.messages ?? []);
    return true;
  }, [conversations, setActiveConversationId, setMessages]);

  useEffect(() => {
    if (!consumePending || pathname !== "/chat" || !ready) return;
    try {
      const pending = window.sessionStorage.getItem(CHAT_DESTINATION_KEY);
      if (pending && applyDestination(pending)) window.sessionStorage.removeItem(CHAT_DESTINATION_KEY);
    } catch { /* optional storage */ }
  }, [applyDestination, consumePending, pathname, ready]);

  const openChat = useCallback((destination: string) => {
    if (busy || !ready) return;
    if (pathname === "/chat") {
      applyDestination(destination);
      return;
    }
    try {
      window.sessionStorage.setItem(CHAT_DESTINATION_KEY, destination);
    } catch {
      // Opening an existing cached thread can still use the normal history restore.
      if (destination !== NEW_CHAT) {
        try { window.localStorage.setItem(HISTORY_ACTIVE_KEY, destination); } catch { /* optional storage */ }
      }
    }
    router.push("/chat");
  }, [applyDestination, busy, pathname, ready, router]);

  return { openChat, newChat: () => openChat(NEW_CHAT) };
}

interface SidebarProps {
  open: boolean;
  onClose: () => void;
  history: Pick<History, "conversations" | "activeConversationId" | "ready">;
  historyBusy: boolean;
  onNewChat: () => void;
  onOpenChat: (id: string) => void;
}

export function Sidebar({ open, onClose, history, historyBusy, onNewChat, onOpenChat }: SidebarProps) {
  const router = useRouter();
  const pathname = usePathname();
  const [query, setQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const [pinnedIds, setPinnedIds] = useState<string[]>([]);
  const panelRef = useRef<HTMLElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    try {
      const raw = JSON.parse(window.localStorage.getItem(PINNED_KEY) ?? "[]");
      if (Array.isArray(raw)) queueMicrotask(() => setPinnedIds(raw.filter((id) => typeof id === "string")));
    } catch { /* optional storage */ }
  }, []);
  useEffect(() => {
    if (!open) return;
    const trigger = document.querySelector<HTMLElement>("[aria-controls='vivian-navigation']");
    const panel = panelRef.current;
    const initial = panel?.querySelector<HTMLElement>(".vs-drawer-nav button[aria-current='page']")
      ?? panel?.querySelector<HTMLElement>(".vs-drawer-nav button");
    initial?.focus({ preventScroll: true });
    return () => {
      if (trigger?.isConnected) window.requestAnimationFrame(() => trigger.focus({ preventScroll: true }));
    };
  }, [open]);

  const items = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase();
    return history.conversations
      .filter((item) => item.messages.length > 0 && (!needle || item.title.toLocaleLowerCase().includes(needle)))
      .sort((a, b) => Number(pinnedIds.includes(b.id)) - Number(pinnedIds.includes(a.id)) || b.updatedAt - a.updatedAt)
      .map((item) => ({ id: item.id, title: item.title || "Daily Talk", meta: new Date(item.updatedAt).toLocaleDateString() }));
  }, [history.conversations, pinnedIds, query]);

  function dismiss() {
    setQuery("");
    setSearching(false);
    onClose();
  }

  function go(href: string) {
    dismiss();
    if (pathname !== href) router.push(href);
  }

  function onDrawerKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      dismiss();
    }
    if (event.key !== "Tab") return;
    const focusable = panelRef.current?.querySelectorAll<HTMLElement>("button:not([disabled]):not([tabindex='-1']), input, [tabindex='0']");
    if (!focusable?.length) return;
    const first = focusable[0], last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }

  function toggleSearch() {
    if (searching) {
      setQuery("");
      setSearching(false);
    } else {
      setSearching(true);
      window.requestAnimationFrame(() => searchRef.current?.focus());
    }
  }

  function togglePin(id: string) {
    const next = pinnedIds.includes(id) ? pinnedIds.filter((item) => item !== id) : [...pinnedIds, id];
    setPinnedIds(next);
    try { window.localStorage.setItem(PINNED_KEY, JSON.stringify(next)); } catch { /* optional storage */ }
  }

  const canChangeChat = history.ready && !historyBusy;

  return (
    <div className={`vs-drawer ${open ? "is-open" : ""}`} aria-hidden={!open} inert={!open}>
      <button type="button" className="vs-drawer-scrim" tabIndex={-1} aria-label="Close menu" onClick={dismiss} />
      <aside ref={panelRef} id="vivian-navigation" className="vs-drawer-panel" role="dialog" aria-modal="true" aria-label="Menu" onKeyDown={onDrawerKeyDown}>
        <ul className="vs-drawer-nav">
          {TABS.map(({ href, label, Icon }) => {
            const active = isCurrentTab(pathname, href);
            return (
              <li key={href}>
                <button type="button" className={active ? "is-active" : ""} aria-current={active ? "page" : undefined} onClick={() => go(href)}><Icon size={22} strokeWidth={active ? 2.35 : 1.9} aria-hidden="true" /><span>{label}</span></button>
              </li>
            );
          })}
        </ul>
        <h2 className="vs-drawer-heading">Chats</h2>
        {searching && (
          <div className="vs-drawer-search">
            <Search size={18} aria-hidden="true" />
            <input ref={searchRef} type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search chats" aria-label="Search chats" />
            {query && <button type="button" aria-label="Clear search" onClick={() => { setQuery(""); searchRef.current?.focus(); }}><X size={18} aria-hidden="true" /></button>}
          </div>
        )}
        <div className="vs-drawer-list">
          {items.length === 0
            ? !history.ready ? <InlineLoading label="กำลังเปิดประวัติแชต…" className="vs-drawer-empty" /> : <p className="vs-drawer-empty">{query.trim() ? "No chats found" : "No chats yet"}</p>
            : <ul className="vs-thread-list" aria-label="Chat history">
                {items.map((item) => {
                  const pinned = pinnedIds.includes(item.id);
                  return (
                    <li key={item.id} className="vs-thread-row">
                      <button type="button" className="vs-chat-item" disabled={!canChangeChat} aria-current={history.activeConversationId === item.id ? "true" : undefined} onClick={() => { dismiss(); onOpenChat(item.id); }}>
                        <span>{item.title}</span><small>{item.meta}</small>
                      </button>
                      <button type="button" className="vs-thread-pin" aria-pressed={pinned} aria-label={`Pin ${item.title}`} title={pinned ? "Unpin chat" : "Pin chat"} disabled={!pinned && pinnedIds.length >= 5} onClick={() => togglePin(item.id)}>
                        <Pin size={15} fill={pinned ? "currentColor" : "none"} aria-hidden="true" />
                      </button>
                    </li>
                  );
                })}
              </ul>}
        </div>
        <div className="vs-drawer-footer">
          <button type="button" className="vs-new" disabled={!canChangeChat} onClick={() => { dismiss(); onNewChat(); }}><SquarePen size={21} aria-hidden="true" /><span>New</span></button>
          <div className="vs-drawer-tools">
            <button type="button" aria-label="Search chats" aria-pressed={searching} onClick={toggleSearch}><Search size={22} aria-hidden="true" /></button>
            <button type="button" aria-label="Settings" onClick={() => go("/setting")}><Settings size={22} aria-hidden="true" /></button>
          </div>
        </div>
      </aside>
    </div>
  );
}

export function SidebarButton({ open, onClick, className = "" }: { open: boolean; onClick: () => void; className?: string }) {
  return <button type="button" className={`vs-round ${className}`} aria-label="Open menu" aria-controls="vivian-navigation" aria-expanded={open} onClick={onClick}><Menu size={23} strokeWidth={2.05} aria-hidden="true" /></button>;
}

export interface ShellProps {
  children: ReactNode;
  title?: string;
  right?: ReactNode;
  hideTabs?: boolean;
}

export default function Shell({ children, title, right, hideTabs }: ShellProps) {
  const pathname = usePathname();
  const [busy, setBusy] = useState(false);
  const [calling, setCalling] = useState(false);
  const [callReady, setCallReady] = useState(false);
  const showCall = useCallback(() => setCallReady(true), []);
  const [micBusy, setMicBusy] = useState(false);
  const callButtonRef = useRef<HTMLButtonElement>(null);
  const callOriginRef = useRef<HTMLElement | null>(null);
  const [authed, setAuthed] = useState(false);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!getAuthToken()) { window.location.replace("/login"); return; }
    queueMicrotask(() => setAuthed(true));
  }, []);
  const history = useConversationHistory(null, "", busy);
  const { openChat, newChat } = useChatDestination(history, busy || micBusy, authed);
  const canCall = !busy && !micBusy && !calling;
  const startCall = useCallback(() => {
    if (!canCall) return;
    callOriginRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setCalling(true);
  }, [canCall]);
  const endCall = () => {
    setCallReady(false);
    setCalling(false);
    window.requestAnimationFrame(() => (callOriginRef.current ?? callButtonRef.current)?.focus({ preventScroll: true }));
  };
  const value = useMemo<ShellValue>(() => ({ history, calling, canCall, startCall, setMicBusy, setBusy }), [history, calling, canCall, startCall]);
  if (!authed) return <LoadingPage label="กำลังตรวจสอบการเข้าสู่ระบบ…" />;
  const ChatCallIcon = pathname === "/chat" && !history.messages.length ? AudioLines : Phone;
  return (
    <ShellContext.Provider value={value}>
      <main className="vs-page" inert={calling && callReady}>
        <header className="vs-header" inert={open}>
          <SidebarButton open={open} onClick={() => setOpen(true)} />
          {title ? <span className="vs-title">{title}</span> : pathname === "/chat" && history.messages.length > 0 ? (
            <div className="vs-chat-identity"><Image src="/favicon.png" alt="" width={32} height={32} unoptimized /><span>Vivian</span></div>
          ) : <span />}
          {right ?? <button ref={callButtonRef} type="button" className="vs-round" disabled={!canCall} aria-label="โทรหา Vivian" onClick={startCall}><ChatCallIcon size={22} aria-hidden="true" /></button>}
        </header>
        <div className="vs-body" inert={open}>
          {calling && !callReady && <div className="vivian-call-loading">
            <InlineLoading label="กำลังเตรียมสาย Vivian…" />
            <button type="button" onClick={endCall}>ยกเลิก</button>
          </div>}
          {children}
        </div>
        {!hideTabs && <BottomTabs inert={open} />}
        <Sidebar open={open} onClose={() => setOpen(false)} history={history} historyBusy={busy || micBusy} onNewChat={newChat} onOpenChat={openChat} />
      </main>
      {calling && <EmbeddedCall accountEmail="" accountId="web" view="call" onCloseCall={endCall} onCallReady={showCall} />}
    </ShellContext.Provider>
  );
}
