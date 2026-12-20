"use client";

import { createContext, useCallback, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type KeyboardEvent, type ReactNode } from "react";
import { usePathname, useRouter } from "next/navigation";
import dynamic from "next/dynamic";
import Link from "next/link";
import Image from "next/image";
import { AudioLines, Grid2X2, Menu, MessageCircle, MessageCircleHeart, Phone, Search, Settings, SquarePen, X } from "lucide-react";
import { getAuthToken } from "@/lib/auth/fetch";
import { APP_LOCALE_TAGS } from "@/lib/i18n/locale";
import { useVivianLocale } from "@/lib/i18n/client";
import { SHELL_MESSAGES } from "@/lib/i18n/shell";
import { useConversationHistory } from "@/lib/use-conversation-history";
import { HISTORY_ACTIVE_KEY } from "@/lib/chat-history";
import { InlineLoading, LoadingPage } from "../components/loading-indicators";
import { ThreadRow } from "./thread-row";
import "./adaptive-layout.css";
import "./thread-row.css";

const wideWorkspaceQuery = "(min-width: 1120px) and (pointer: fine)";
const getWideWorkspace = () => window.matchMedia(wideWorkspaceQuery).matches;
const getCompactWorkspace = () => false;
function subscribeWorkspace(change: () => void) {
  const query = window.matchMedia(wideWorkspaceQuery);
  query.addEventListener("change", change);
  return () => query.removeEventListener("change", change);
}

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

const TAB_HANDOFF_LIMIT = 2500;
type TabOrigin = { slot: number; scaleX: number; scaleY: number };
type TabGlide = {
  from: TabOrigin;
  originPath: string;
  to: (typeof TABS)[number]["href"];
  toIndex: number;
  startedAt: number;
  duration: number;
  keyboard: boolean;
};
// Page-specific rails remount; only this short-lived motion clock crosses routes.
let pendingTabGlide: TabGlide | undefined;

function tabOrigin(puck: HTMLSpanElement, activeIndex: number, old: Animation | null): TabOrigin {
  const resting = { slot: activeIndex, scaleX: 1, scaleY: 1 };
  if (!old || old.playState === "idle" || !puck.offsetWidth || !puck.offsetHeight) return resting;
  const tabs = puck.parentElement?.querySelectorAll<HTMLElement>(".vs-tab");
  const a = tabs?.[0]?.getBoundingClientRect();
  const b = tabs?.[1]?.getBoundingClientRect();
  if (!a || !b) return resting;
  // Only interrupted clicks need the actual position; never measure during route commit.
  const centerX = (rect: DOMRect) => rect.x + rect.width / 2;
  const centerY = (rect: DOMRect) => rect.y + rect.height / 2;
  const dx = centerX(b) - centerX(a);
  const dy = centerY(b) - centerY(a);
  const lengthSquared = dx * dx + dy * dy;
  if (lengthSquared < 4) return resting;
  const visual = puck.getBoundingClientRect();
  return {
    slot: ((centerX(visual) - centerX(a)) * dx + (centerY(visual) - centerY(a)) * dy) / lengthSquared,
    scaleX: visual.width / puck.offsetWidth,
    scaleY: visual.height / puck.offsetHeight,
  };
}

function tabGlideDuration(puck: HTMLSpanElement): number {
  const tokens = getComputedStyle(puck);
  const timing = (tokens.getPropertyValue("--vx-tab-travel") || tokens.getPropertyValue("--vs-motion-settle")).trim();
  return Number.parseFloat(timing) * (timing.endsWith("ms") ? 1 : 1000);
}

function animateTabGlide(puck: HTMLSpanElement, movement: TabGlide, hold: boolean): Animation | null {
  const { from, toIndex, startedAt, duration } = movement;
  const elapsed = Math.max(0, performance.now() - startedAt);
  if (!(duration > elapsed) || Math.abs(from.slot - toIndex) < .02 || typeof puck.animate !== "function") return null;
  const vertical = puck.parentElement && getComputedStyle(puck.parentElement).flexDirection === "column";
  const frame = (fraction: number, scaleX: number, scaleY: number, offset: number, easing?: string) => {
    const slot = toIndex + (from.slot - toIndex) * fraction;
    return { offset, easing, transform: "translate3d(calc(" + slot + " * var(--vs-tab-step-x)), calc(" + slot
      + " * var(--vs-tab-step-y)), 0px) scale(" + scaleX + "," + scaleY + ")" };
  };
  const stretch = (fraction: number, along: number, cross: number, at: number, easing: string) =>
    frame(fraction, vertical ? cross : along, vertical ? along : cross, at, easing);
  const animation = puck.animate([
    frame(1, from.scaleX, from.scaleY, 0, "cubic-bezier(.18,.78,.35,1)"),
    stretch(.41, 1.34, .88, .37, "cubic-bezier(.23,.74,.26,1)"),
    stretch(-.036, .96, 1.075, .72, "ease-out"),
    stretch(.008, 1.025, .982, .88, "ease-out"),
    frame(0, 1, 1, 1),
  ], { duration, fill: "both" });
  animation.currentTime = elapsed;
  // Once on the destination, CSS already has the new slot. On the source
  // keep the settled highlight while the actual Next link is still loading.
  if (!hold) animation.addEventListener("finish", () => animation.cancel(), { once: true });
  return animation;
}

export function BottomTabs({ className = "", inert, onReselect }: { className?: string; inert?: boolean; onReselect?: () => void }) {
  const { t } = useVivianLocale(SHELL_MESSAGES);
  const pathname = usePathname();
  const activeIndex = TABS.findIndex(({ href }) => isCurrentTab(pathname, href));
  const puckRef = useRef<HTMLSpanElement>(null);
  const animationRef = useRef<Animation | null>(null);
  const rollbackRef = useRef<number | undefined>(undefined);
  const handoffRef = useRef<TabGlide | undefined>(undefined);

  const stopGlide = useCallback(() => {
    animationRef.current?.cancel();
    animationRef.current = null;
    if (rollbackRef.current !== undefined) window.clearTimeout(rollbackRef.current);
    rollbackRef.current = undefined;
  }, []);

  useLayoutEffect(() => {
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    if (pendingTabGlide?.to === pathname) {
      handoffRef.current = pendingTabGlide;
      pendingTabGlide = undefined;
    }
    if (handoffRef.current?.to !== pathname) handoffRef.current = undefined;
    const movement = handoffRef.current;
    const puck = puckRef.current;
    if (movement) {
      if (puck && activeIndex >= 0 && performance.now() - movement.startedAt < TAB_HANDOFF_LIMIT) {
        // Preserve focus for keyboard navigation without stealing it from a dialog.
        if (movement.keyboard && document.activeElement === document.body) {
          puck.parentElement?.querySelector<HTMLAnchorElement>('[aria-current="page"]')?.focus({ preventScroll: true });
        }
        if (!motion.matches) animationRef.current = animateTabGlide(puck, movement, false);
      }
    }
    const respectReducedMotion = () => { if (motion.matches) stopGlide(); };
    motion.addEventListener("change", respectReducedMotion);
    return () => {
      motion.removeEventListener("change", respectReducedMotion);
      stopGlide();
    };
  }, [activeIndex, pathname, stopGlide]);

  return (
    <nav className={`vs-tabs ${className}`} aria-label={t("Main")} inert={inert}>
      <div className="vs-tab-track" style={{ "--vs-current-tab": activeIndex } as CSSProperties}>
        {activeIndex >= 0 && <span ref={puckRef} className="vs-tab-puck" aria-hidden="true" />}
        {TABS.map(({ href, label, Icon }, index) => {
          const active = activeIndex === index;
          return (
            <Link key={href} href={href} className={`vs-tab ${active ? "is-active" : ""}`} aria-label={t(label)} title={t(label)} aria-current={active ? "page" : undefined} onClick={(event) => {
              if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
              const previous = pendingTabGlide;
              const returning = active && previous?.originPath === pathname && previous.to !== href
                && performance.now() - previous.startedAt < TAB_HANDOFF_LIMIT;
              // While Next is still resolving a different destination, tapping
              // this tab must supersede that navigation, not be a no-op.
              if (href === pathname && !returning) { event.preventDefault(); onReselect?.(); return; }
              const keyboard = event.detail === 0;
              const puck = puckRef.current;
              if (!puck || activeIndex < 0 || (active && !returning && !keyboard)) return;
              const canGlide = (!active || returning) && !window.matchMedia("(prefers-reduced-motion: reduce)").matches && typeof puck.animate === "function";
              const from = canGlide ? tabOrigin(puck, activeIndex, animationRef.current) : { slot: activeIndex, scaleX: 1, scaleY: 1 };
              const movement = { from, originPath: pathname, to: href, toIndex: index, startedAt: performance.now(), duration: canGlide ? tabGlideDuration(puck) : 0, keyboard };
              stopGlide();
              pendingTabGlide = movement;
              if (!canGlide) return;
              animationRef.current = animateTabGlide(puck, movement, href !== pathname);
              rollbackRef.current = window.setTimeout(() => {
                if (pendingTabGlide !== movement) return;
                pendingTabGlide = undefined;
                stopGlide();
              }, TAB_HANDOFF_LIMIT);
            }}>
              <Icon size={25} strokeWidth={active ? 2.35 : 1.85} aria-hidden="true" />
              <span className="vs-tab-label" aria-hidden="true">{t(label)}</span>
            </Link>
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
  persistent?: boolean;
  onClose: () => void;
  history: Pick<History, "conversations" | "activeConversationId" | "ready" | "deleteConversation" | "deleteNotice">;
  historyBusy: boolean;
  onNewChat: () => void;
  onOpenChat: (id: string) => void;
}

export function Sidebar({ open, persistent = false, onClose, history, historyBusy, onNewChat, onOpenChat }: SidebarProps) {
  const router = useRouter();
  const { locale, t } = useVivianLocale(SHELL_MESSAGES);
  const pathname = usePathname();
  const [query, setQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const [pinnedIds, setPinnedIds] = useState<string[]>([]);
  const [revealed, setRevealed] = useState<string | null>(null);
  const [exit, setExit] = useState<{ id: string; index: number } | null>(null);
  const [recentDeletes, setRecentDeletes] = useState<string[]>([]);
  const hintId = useId();
  const panelRef = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!exit) return;
    const timer = window.setTimeout(() => setExit(null), 175);
    return () => window.clearTimeout(timer);
  }, [exit]);
  const searchRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    try {
      const raw = JSON.parse(window.localStorage.getItem(PINNED_KEY) ?? "[]");
      if (Array.isArray(raw)) queueMicrotask(() => setPinnedIds(raw.filter((id) => typeof id === "string")));
    } catch { /* optional storage */ }
  }, []);
  useEffect(() => {
    if (!open || persistent) return;
    const trigger = document.querySelector<HTMLElement>("[aria-controls='vivian-navigation']");
    const panel = panelRef.current;
    const initial = panel?.querySelector<HTMLElement>(".vs-drawer-nav button[aria-current='page']")
      ?? panel?.querySelector<HTMLElement>(".vs-drawer-nav button");
    initial?.focus({ preventScroll: true });
    return () => {
      if (trigger?.isConnected) window.requestAnimationFrame(() => trigger.focus({ preventScroll: true }));
    };
  }, [open, persistent]);

  const items = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase();
    return history.conversations
      .filter((item) => item.messages.length > 0 && (!needle || item.title.toLocaleLowerCase().includes(needle)))
      .sort((a, b) => Number(pinnedIds.includes(b.id)) - Number(pinnedIds.includes(a.id)) || b.updatedAt - a.updatedAt)
      .map((item) => ({ id: item.id, title: item.title || t("Daily Talk"), meta: new Date(item.updatedAt).toLocaleDateString(APP_LOCALE_TAGS[locale]) }));
  }, [history.conversations, locale, pinnedIds, query, t]);

  function dismiss() {
    setRevealed(null);
    setQuery("");
    setSearching(false);
    onClose();
  }

  function go(href: string) {
    dismiss();
    if (pathname !== href) router.push(href);
  }

  function onDrawerKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (persistent) return;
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
  function deleteThread(id: string) {
    if (!canChangeChat) return;
    const index = items.findIndex(item => item.id === id);
    if (index < 0) return;
    const list = panelRef.current;
    const rows = list?.querySelectorAll<HTMLButtonElement>(".vs-thread-row .vs-chat-item");
    if (rows?.[index]?.parentElement?.contains(document.activeElement)) {
      (rows[index+1] ?? rows[index-1] ?? list?.querySelector<HTMLButtonElement>(".vs-new"))?.focus({ preventScroll: true });
    }
    setRevealed(null); setExit({ id, index });
    setRecentDeletes(prev => [...prev.filter(item => item !== id).slice(-15), id]);
    void history.deleteConversation(id).then(deleted => {
      if (!deleted) return; // Retain its pin and position if the backed-up thread returns.
      // Read fresh pins: a different tab or a later tap may have changed them while the server worked.
      try {
        const raw: unknown = JSON.parse(window.localStorage.getItem(PINNED_KEY) ?? "[]");
        if (!Array.isArray(raw) || !raw.includes(id)) return;
        const pins = raw.filter((entry): entry is string => typeof entry === "string" && entry !== id);
        window.localStorage.setItem(PINNED_KEY, JSON.stringify(pins));
        setPinnedIds(pins);
      } catch { setPinnedIds(prev => prev.filter(pin => pin !== id)); }
    });
  }
  const rows = items.map(item => <ThreadRow key={item.id} {...item} active={history.activeConversationId === item.id}
    pinned={pinnedIds.includes(item.id)} atLimit={pinnedIds.length >= 5} disabled={!canChangeChat || (!open && !persistent)}
    open={revealed === item.id} restore={recentDeletes.includes(item.id)} hintId={hintId}
    onReveal={show => setRevealed(prev => show ? item.id : prev === item.id ? null : prev)}
    onPin={() => togglePin(item.id)} onDelete={() => deleteThread(item.id)} onVisit={() => { dismiss(); onOpenChat(item.id); }} />);
  if (exit && !items.some(item => item.id === exit.id)) {
    // The deleted row and all of its actions are immediately gone; only its empty gap animates.
    rows.splice(Math.min(exit.index, rows.length), 0, <li className="vs-thread-exit" aria-hidden="true" key={"exit:" + exit.id} />);
  }

  return (
    <div className={`vs-drawer ${persistent ? "is-persistent" : open ? "is-open" : ""}`} aria-hidden={(!open && !persistent) || undefined} inert={!open && !persistent}>
      {!persistent && <button type="button" className="vs-drawer-scrim" tabIndex={-1} aria-label={t("Close menu")} onClick={dismiss} />}
      <aside ref={panelRef} id="vivian-navigation" className="vs-drawer-panel" role={persistent ? undefined : "dialog"} aria-modal={persistent ? undefined : true} aria-label={persistent ? t("Vivian workspace") : t("Menu")} onKeyDown={onDrawerKeyDown}>
        {persistent && <div className="vs-desktop-brand"><Image src="/favicon.png" alt="" width={23} height={23} unoptimized />Vivian</div>}
        <ul className="vs-drawer-nav">
          {TABS.map(({ href, label, Icon }) => {
            const active = isCurrentTab(pathname, href);
            return (
              <li key={href}>
                <button type="button" className={active ? "is-active" : ""} aria-current={active ? "page" : undefined} onClick={() => go(href)}><Icon size={22} strokeWidth={active ? 2.35 : 1.9} aria-hidden="true" /><span>{t(label)}</span></button>
              </li>
            );
          })}
        </ul>
        <h2 className="vs-drawer-heading">{t("Chats")}</h2>
        {searching && (
          <div className="vs-drawer-search">
            <Search size={18} aria-hidden="true" />
            <input ref={searchRef} type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder={t("Search chats")} aria-label={t("Search chats")} />
            {query && <button type="button" aria-label={t("Clear search")} onClick={() => { setQuery(""); searchRef.current?.focus(); }}><X size={18} aria-hidden="true" /></button>}
          </div>
        )}
        <div className="vs-drawer-list">
          <span id={hintId} className="vs-thread-hint">{t("Swipe left, press Left Arrow or right-click for actions. Hold Delete to remove a chat.")}</span>
          {rows.length === 0
            ? !history.ready ? <InlineLoading label={t("กำลังเปิดประวัติแชต…")} className="vs-drawer-empty" /> : <p className="vs-drawer-empty">{query.trim() ? t("No chats found") : t("No chats yet")}</p>
            : <ul className="vs-thread-list" aria-label={t("Chat history")}>{rows}</ul>}
          <div role="status" aria-live="polite">{history.deleteNotice && <p className="vs-thread-notice">{t(history.deleteNotice)}</p>}</div>
        </div>
        <div className="vs-drawer-footer">
          <button type="button" className="vs-new" disabled={!canChangeChat} onClick={() => { dismiss(); onNewChat(); }}><SquarePen size={21} aria-hidden="true" /><span>{t("New")}</span></button>
          <div className="vs-drawer-tools">
            <button type="button" aria-label={t("Search chats")} aria-pressed={searching} onClick={toggleSearch}><Search size={22} aria-hidden="true" /></button>
            <button type="button" aria-label={t("Settings")} onClick={() => go("/setting")}><Settings size={22} aria-hidden="true" /></button>
          </div>
        </div>
      </aside>
    </div>
  );
}

export function SidebarButton({ open, onClick, className = "" }: { open: boolean; onClick: () => void; className?: string }) {
  const { t } = useVivianLocale(SHELL_MESSAGES);
  return <button type="button" className={`vs-round ${className}`} aria-label={t("Open menu")} aria-controls="vivian-navigation" aria-expanded={open} onClick={onClick}><Menu size={23} strokeWidth={2.05} aria-hidden="true" /></button>;
}

export interface ShellProps {
  children: ReactNode;
  title?: ReactNode;
  right?: ReactNode;
  hideTabs?: boolean;
}

export default function Shell({ children, title, right, hideTabs }: ShellProps) {
  const { t } = useVivianLocale(SHELL_MESSAGES);
  const pathname = usePathname();
  const [busy, setBusy] = useState(false);
  const [calling, setCalling] = useState(false);
  const [callReady, setCallReady] = useState(false);
  const showCall = useCallback(() => setCallReady(true), []);
  const [micBusy, setMicBusy] = useState(false);
  const callButtonRef = useRef<HTMLButtonElement>(null);
  const callOriginRef = useRef<HTMLElement | null>(null);
  const [authed, setAuthed] = useState(false);
  const [drawerOpen, setOpen] = useState(false);
  const desktop = useSyncExternalStore(subscribeWorkspace, getWideWorkspace, getCompactWorkspace);
  const open = drawerOpen && !desktop;
  useEffect(() => {
    if (desktop && drawerOpen) queueMicrotask(() => setOpen(false));
  }, [desktop, drawerOpen]);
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
  if (!authed) return <LoadingPage label={t("กำลังตรวจสอบการเข้าสู่ระบบ…")} />;
  const ChatCallIcon = pathname === "/chat" && !history.messages.length ? AudioLines : Phone;
  return (
    <ShellContext.Provider value={value}>
      <main className="vs-page" inert={calling && callReady}>
        <header className="vs-header" inert={open}>
          <SidebarButton open={open} onClick={() => setOpen(true)} />
          {title ? <span className="vs-title">{title}</span> : pathname === "/chat" && history.messages.length > 0 ? (
            <div className="vs-chat-identity"><Image src="/favicon.png" alt="" width={32} height={32} unoptimized /><span>Vivian</span></div>
          ) : <span />}
          {right ?? <button ref={callButtonRef} type="button" className="vs-round" disabled={!canCall} aria-label={t("โทรหา Vivian")} onClick={startCall}><ChatCallIcon size={22} aria-hidden="true" /></button>}
        </header>
        <div className="vs-body" inert={open}>
          {calling && !callReady && <div className="vivian-call-loading">
            <InlineLoading label={t("กำลังเตรียมสาย Vivian…")} />
            <button type="button" onClick={endCall}>{t("ยกเลิก")}</button>
          </div>}
          {children}
        </div>
        {!hideTabs && <BottomTabs inert={open} />}
        <Sidebar open={open} persistent={desktop} onClose={() => setOpen(false)} history={history} historyBusy={busy || micBusy} onNewChat={newChat} onOpenChat={openChat} />
      </main>
      {calling && <EmbeddedCall accountEmail="" accountId="web" view="call" onCloseCall={endCall} onCallReady={showCall} />}
    </ShellContext.Provider>
  );
}
