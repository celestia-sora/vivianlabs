"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { usePathname, useRouter } from "next/navigation";
import dynamic from "next/dynamic";
import { House, MessageCircle, MessageCircleHeart, Phone, Search, Settings, SquarePen, X } from "lucide-react";
import { getAuthToken } from "@/lib/auth/fetch";
import { useConversationHistory } from "@/lib/use-conversation-history";
import { HISTORY_ACTIVE_KEY } from "@/lib/chat-history";
import MorphIcon from "@/components/ui/smoothui/morph-icon";
import PinnedList from "@/components/ui/smoothui/pinned-list";

type History = ReturnType<typeof useConversationHistory>;
interface ShellValue { history: History; calling: boolean; setMicBusy: (busy: boolean) => void; setBusy: (busy: boolean) => void; openSidebar: () => void; newChat: () => void }
const ShellContext = createContext<ShellValue | null>(null);
export function useShell(): ShellValue {
  const value = useContext(ShellContext);
  if (!value) throw new Error("useShell must be used inside <Shell>");
  return value;
}

const PINNED_KEY = "vivian-pinned-chats";
const EmbeddedCall = dynamic(() => import("../companion"), {
  ssr: false,
  loading: () => <div className="call-screen" role="status">กำลังเปิดสาย Vivian…</div>,
});
export const TABS = [
  { href: "/home", label: "Home", Icon: House },
  { href: "/chat", label: "Chat", Icon: MessageCircle },
  { href: "/companion", label: "Companion", Icon: MessageCircleHeart },
  { href: "/setting", label: "Settings", Icon: Settings },
] as const;

export function BottomTabs({ className = "" }: { className?: string }) {
  const pathname = usePathname();
  const router = useRouter();
  return (
    <nav className={`vs-tabs ${className}`} aria-label="Main">
      {TABS.map(({ href, label, Icon }) => {
        const active = pathname === href;
        return (
          <button key={href} type="button" className={`vs-tab ${active ? "is-active" : ""}`} aria-label={label} aria-current={active ? "page" : undefined} onClick={() => router.push(href)}>
            <Icon size={26} strokeWidth={active ? 2.4 : 1.8} aria-hidden="true" />
            <span className="vs-tab-label" aria-hidden="true">{label}</span>
          </button>
        );
      })}
    </nav>
  );
}

function Sidebar({ open, onClose }: { open: boolean; onClose: () => void }) {
  const router = useRouter();
  const pathname = usePathname();
  const { history, newChat } = useShell();
  const [query, setQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const [pinnedIds, setPinnedIds] = useState<string[]>([]);
  useEffect(() => {
    try { const raw = JSON.parse(window.localStorage.getItem(PINNED_KEY) ?? "[]"); if (Array.isArray(raw)) queueMicrotask(() => setPinnedIds(raw.filter((id) => typeof id === "string"))); } catch { /* ignore */ }
  }, []);
  const items = useMemo(() => history.conversations
    .filter((item) => item.messages.length > 0)
    .filter((item) => !query.trim() || item.title.toLowerCase().includes(query.trim().toLowerCase()))
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .map((item) => ({ id: item.id, title: item.title || "Daily Talk", meta: new Date(item.updatedAt).toLocaleDateString() })), [history.conversations, query]);
  const openConversation = useCallback((id: string) => {
    try { window.localStorage.setItem(HISTORY_ACTIVE_KEY, id); } catch { /* ignore */ }
    onClose();
    history.setActiveConversationId(id);
    const selected = history.conversations.find((item) => item.id === id);
    if (selected) history.setMessages(selected.messages);
    router.push("/chat");
  }, [history, onClose, router]);
  const go = (href: string) => { onClose(); router.push(href); };
  const nav = TABS;
  return (
    <div className={`vs-drawer ${open ? "is-open" : ""}`} aria-hidden={!open} inert={!open}>
      <button type="button" className="vs-drawer-scrim" tabIndex={open ? 0 : -1} aria-label="Close menu" onClick={onClose} />
      <aside className="vs-drawer-panel" aria-label="Sidebar">
        <div className="vs-drawer-top">
          <strong>Vivian</strong>
          <button type="button" className="vs-round" aria-label="Close sidebar" onClick={onClose}><X size={20} aria-hidden="true" /></button>
        </div>
        <ul className="vs-drawer-nav">
          {nav.map(({ href, label, Icon }) => (
            <li key={href}>
              <button type="button" className={pathname === href ? "is-active" : ""} onClick={() => go(href)}><Icon size={26} strokeWidth={1.9} aria-hidden="true" /><span>{label}</span></button>
            </li>
          ))}
        </ul>
        <h2 className="vs-drawer-heading">Chats</h2>
        {searching && (
          <div className="vs-drawer-search">
            <Search size={16} aria-hidden="true" />
            <input autoFocus value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search chats" aria-label="Search chats" />
            <button type="button" aria-label="Clear search" onClick={() => { setQuery(""); setSearching(false); }}><X size={16} /></button>
          </div>
        )}
        <div className="vs-drawer-list">
          {items.length === 0
            ? <p className="vs-drawer-empty">{query ? "No chats found" : "No chats yet"}</p>
            : <PinnedList
                items={items}
                label="Chat history"
                pinnedIds={pinnedIds}
                maxPinned={5}
                onPinnedChange={(ids) => { setPinnedIds(ids); try { window.localStorage.setItem(PINNED_KEY, JSON.stringify(ids)); } catch { /* ignore */ } }}
                emptyPinnedMessage="Press the row edge to pin a chat"
                renderItem={(item) => (
                  <button type="button" className="vs-chat-item" onClick={(event) => { event.stopPropagation(); openConversation(item.id); }}>
                    <span>{item.title}</span><small>{item.meta}</small>
                  </button>
                )}
              />}
        </div>
        <div className="vs-drawer-footer">
          <button type="button" className="vs-new" onClick={() => { onClose(); newChat(); }}><SquarePen size={20} aria-hidden="true" /><span>New</span></button>
          <div className="vs-drawer-tools">
            <button type="button" aria-label="Search chats" onClick={() => setSearching((value) => !value)}><Search size={22} /></button>
          </div>
        </div>
      </aside>
    </div>
  );
}

export interface ShellProps {
  children: ReactNode;
  /** Centre label of the header, e.g. "Hold to pin". */
  title?: string;
  /** Element on the right of the header (call / settings button). */
  right?: ReactNode;
  /** Hide the bottom tabs (used by full-screen pages). */
  hideTabs?: boolean;
}

export default function Shell({ children, title, right, hideTabs }: ShellProps) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [calling, setCalling] = useState(false);
  const [micBusy, setMicBusy] = useState(false);
  const callButtonRef = useRef<HTMLButtonElement>(null);
  const [authed, setAuthed] = useState(false);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!getAuthToken()) { window.location.replace("/login"); return; }
    queueMicrotask(() => setAuthed(true));
  }, []);
  const history = useConversationHistory(null, "", busy);
  const { setActiveConversationId, setMessages } = history;
  const newChat = useCallback(() => {
    const id = crypto.randomUUID();
    try { window.localStorage.setItem(HISTORY_ACTIVE_KEY, id); } catch { /* ignore */ }
    setActiveConversationId(id);
    setMessages([]);
    router.push("/chat");
  }, [router, setActiveConversationId, setMessages]);
  const value = useMemo<ShellValue>(() => ({ history, calling, setMicBusy, setBusy, openSidebar: () => setOpen(true), newChat }), [history, calling, newChat]);
  if (!authed) return <main className="vs-page" aria-busy="true" />;
  return (
    <ShellContext.Provider value={value}>
      <main className="vs-page" inert={calling}>
        <header className="vs-header">
          <button type="button" className="vs-round" aria-label="Open menu" aria-expanded={open} onClick={() => setOpen(true)}><MorphIcon variant="menu" size={22} active={open} /></button>
          {title ? <span className="vs-title">{title}</span> : <span />}
          {right ?? <button ref={callButtonRef} type="button" className="vs-round" disabled={busy || micBusy} aria-label="โทรหา Vivian" onClick={() => setCalling(true)}><Phone size={21} aria-hidden="true" /></button>}
        </header>
        <div className="vs-body">{children}</div>
        {!hideTabs && <BottomTabs />}
        <Sidebar open={open} onClose={() => setOpen(false)} />
      </main>
      {calling && <EmbeddedCall accountEmail="" accountId="web" view="call" onCloseCall={() => { setCalling(false); window.requestAnimationFrame(() => callButtonRef.current?.focus()); }} />}
    </ShellContext.Provider>
  );
}
