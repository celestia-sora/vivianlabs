"use client";
import { scheduleBackgroundWork } from "@/lib/startup-background";
import { useCallback, useEffect, useRef, useReducer, type SetStateAction } from "react";
import { getAuthToken, TOKEN_KEY } from "@/lib/auth/fetch";
import type { Connector } from "@/lib/chat-connectors";
import { historyMutations, type RemovalEvent } from "@/lib/history-mutations";
import { appendHistory, deleteCloudHistory, fetchHistory, HistoryRequestError } from "@/lib/chat-history-client";
import { HISTORY_ACTIVE_KEY, HISTORY_CACHE_KEY, mergeHistory, normalizeHistory, type HistoryConversation, type HistoryMessage } from "@/lib/chat-history";

interface HistoryView {
  messages: HistoryMessage[];
  googleConnectors: Connector[];
  conversations: HistoryConversation[];
  activeConversationId: string;
  ready: boolean;
  notice: string | null;
  deleteNotice: string | null;
}
type Threads = Pick<HistoryView, "conversations" | "messages" | "activeConversationId">;
function applyRemoval(view: Threads, { kind, removal }: RemovalEvent, initial: HistoryMessage | null, busy: boolean): Threads {
  const { thread, fallbackId, index } = removal;
  const conversations = view.conversations.filter(item => item.id !== thread.id);
  if (kind === "hide") {
    return view.activeConversationId === thread.id && fallbackId
      ? { conversations, activeConversationId: fallbackId, messages: initial ? [initial] : [] }
      : { ...view, conversations };
  }
  conversations.splice(Math.min(index, conversations.length), 0, thread);
  if (view.activeConversationId !== fallbackId || busy || view.messages.some(message => message.from === "me")) return { ...view, conversations };
  return { conversations: conversations.filter(item => item.id !== fallbackId || item.messages.some(m => m.from === "me")), activeConversationId: thread.id, messages: thread.messages };
}
type HistoryAction =
  | { kind: "dots"; source: string; id: string; dots: HistoryMessage["dots"] }
  | { kind: "removal"; event: RemovalEvent; initial: HistoryMessage | null; busy: boolean; notice: string | null }
  | { kind: "deleteNotice"; value: string | null }
  | { kind: "messages"; value: SetStateAction<HistoryMessage[]>; pendingText: string }
  | { kind: "conversations"; value: HistoryConversation[] }
  | { kind: "active"; value: string }
  | { kind: "googleConnectors"; value: Connector[] }
  | { kind: "ready"; value: boolean }
  | { kind: "notice"; value: string | null };
function historyReducer(view: HistoryView, action: HistoryAction): HistoryView {
  if (action.kind === "dots") {
    const update = (items: HistoryMessage[]) => items.map(item => item.id === action.id && item.from === "me"
      ? { ...item, dots: action.dots } : item);
    return { ...view, messages: view.activeConversationId === action.source ? update(view.messages) : view.messages,
      conversations: view.conversations.map(thread => thread.id === action.source
        ? { ...thread, messages: update(thread.messages) } : thread) };
  }
  if (action.kind === "removal") return { ...view, ...applyRemoval(view, action.event, action.initial, action.busy), deleteNotice: action.notice };
  if (action.kind === "deleteNotice") return { ...view, deleteNotice: action.value };
  if (action.kind === "messages") {
    const messages = typeof action.value === "function" ? action.value(view.messages) : action.value;
    if (!view.ready || !view.activeConversationId) return { ...view, messages };
    const filtered = messages.filter((message) => message.text !== action.pendingText);
    const existing = view.conversations.find((item) => item.id === view.activeConversationId);
    const firstUser = filtered.find((message) => message.from === "me");
    const title = existing?.title && existing.title !== "Daily Talk" ? existing.title : firstUser?.text.slice(0, 42) ?? "Daily Talk";
    const updatedAt = Math.max(existing?.updatedAt ?? 0, ...filtered.map((message) => Date.parse(message.timestamp ?? "") || 0));
    // An interrupted deletion must not recreate the cloud thread just because
    // a route mounted. A new user turn deliberately resumes the local thread.
    const preserveMarker = existing?.deletionUnconfirmed && !filtered.some(message =>
      message.from === "me" && !existing.messages.some(previous => previous.id === message.id));
    const item = { id: view.activeConversationId, title, updatedAt: updatedAt || Date.now(), messages: filtered,
      cloud: preserveMarker || !existing?.deletionUnconfirmed ? existing?.cloud : false,
      ...(preserveMarker ? { deletionUnconfirmed: true } : {}) };
    return { ...view, messages, conversations: [item, ...view.conversations.filter((conversation) => conversation.id !== item.id)] };
  }
  if (action.kind === "conversations") return { ...view, conversations: action.value };
  if (action.kind === "active") return { ...view, activeConversationId: action.value };
  if (action.kind === "googleConnectors") return view.googleConnectors.join(",")===action.value.join(",") ? view : {...view,googleConnectors:action.value};
  if (action.kind === "ready") return { ...view, ready: action.value };
  return { ...view, notice: action.value };
}
export function useConversationHistory(initial: HistoryMessage | null, pendingText: string, busy: boolean) {
  const initialRef = useRef(initial);
  const cloudRestoreId = useRef<string | null>(null);
  const [view, dispatch] = useReducer(historyReducer, { messages: initial ? [initial] : [], googleConnectors: [], conversations: [], activeConversationId: "", ready: false, notice: null, deleteNotice: null });
  const { messages, conversations, googleConnectors, activeConversationId, ready, notice } = view;
  const setMessages = useCallback((value: SetStateAction<HistoryMessage[]>) => dispatch({ kind: "messages", value, pendingText }), [pendingText]);
  const setConversations = useCallback((value: HistoryConversation[]) => dispatch({ kind: "conversations", value }), []);
  const setActiveConversationId = useCallback((value: string) => dispatch({ kind: "active", value }), []);
  const setReady = useCallback((value: boolean) => dispatch({ kind: "ready", value }), []);
  const setNotice = useCallback((value: string | null) => dispatch({ kind: "notice", value }), []);
  const state = useRef({ conversations, activeConversationId, messages, busy, ready });
  useEffect(() => { state.current = { conversations, activeConversationId, messages, busy, ready }; }, [conversations, activeConversationId, messages, busy, ready]);
  const paused = useRef(false), mounted = useRef(false), generation = useRef(0);
  const saving = useRef<Promise<void> | null>(null);
  const refreshing = useRef(false), refreshCount = useRef(0), cloudAvailable = useRef(false);
  const acknowledged = useRef(new Set<string>()), known = useRef(new Set<string>());
  const cache = useCallback((items: HistoryConversation[]) => {
    if (!mounted.current) return;
    const saved = historyMutations().forCache(items).map((item) => ({ ...item, cloud: known.current.has(item.id) || item.cloud, messages: item.messages.map((message) => ({ ...message, synced: message.synced || acknowledged.current.has(message.id!) })) }));
    try { localStorage.setItem(HISTORY_CACHE_KEY, JSON.stringify(saved)); } catch {}
  }, []);
  const sync = useCallback(async (): Promise<void> => {
    if (paused.current || !state.current.ready) return;
    if (saving.current) return saving.current;
    const currentGeneration = generation.current;
    const mutations = historyMutations();
    const work = async () => {
      try {
        let hadTransientError = false;
        const staleIds = new Set<string>();
        for (const conversation of state.current.conversations) {
          // keep welcome-only threads local until the user sends a message
          if (conversation.deletionUnconfirmed) continue;
          if (!conversation.messages.some((message) => message.from === "me")) continue;
          const pending = conversation.messages.filter((message) => !message.synced && !acknowledged.current.has(message.id!));
          for (let index = 0; index < pending.length; index += 100) {
            if (paused.current || generation.current !== currentGeneration) return;
            if (mutations !== historyMutations() || !mounted.current) return;
            if (mutations.hidden.has(conversation.id)) break;
            const batch = pending.slice(index, index + 100);
            try {
              await mutations.trackAppend(conversation.id, appendHistory(conversation, batch, !known.current.has(conversation.id) && !conversation.cloud));
              if (!mounted.current || mutations !== historyMutations()) return;
              cloudAvailable.current = true;
              known.current.add(conversation.id);
              batch.forEach((message) => acknowledged.current.add(message.id!));
              cache(state.current.conversations);
            } catch (error) {
              if (error instanceof HistoryRequestError && (error.status === 409 || error.status === 404)) {
                staleIds.add(conversation.id);
                break;
              }
              hadTransientError = true;
              throw error;
            }
          }
        }
        if (staleIds.size && mounted.current && generation.current === currentGeneration) {
          const remaining = state.current.conversations.filter((item) => !staleIds.has(item.id));
          for (const id of staleIds) {
            known.current.delete(id);
            const dropped = state.current.conversations.find((item) => item.id === id);
            dropped?.messages.forEach((message) => { if (message.id) acknowledged.current.delete(message.id); });
          }
          const activeDropped = staleIds.has(state.current.activeConversationId);
          const nextId = activeDropped ? crypto.randomUUID() : state.current.activeConversationId;
          state.current.conversations = remaining;
          state.current.activeConversationId = nextId;
          setConversations(remaining);
          if (activeDropped) {
            setActiveConversationId(nextId);
            setMessages(initialRef.current ? [initialRef.current] : []);
          }
          cache(remaining);
          try { localStorage.setItem(HISTORY_ACTIVE_KEY, nextId); } catch {}
        }
        if (!hadTransientError && mounted.current && generation.current === currentGeneration) if (cloudAvailable.current) setNotice(null);
      } catch {
        if (mounted.current && generation.current === currentGeneration) setNotice("ยังซิงก์แชตขึ้นคลาวด์ไม่ได้นะ เซฟไว้ในเครื่องนี้ให้ก่อน เดี๋ยวลองส่งให้อีกที");
      }
    };
    saving.current = work();
    try { await saving.current; } finally { saving.current = null; }
  }, [cache, setActiveConversationId, setConversations, setMessages, setNotice]);
  const refresh = useCallback(async (signal?: AbortSignal): Promise<void> => {
    if (paused.current || refreshing.current || (state.current.ready && state.current.busy)) return;
    refreshing.current = true;
    const refreshId = ++refreshCount.current;
    const currentGeneration = generation.current;
    const mutations = historyMutations(), revision = mutations.revision;
    try {
      const token=getAuthToken();
      let connectors: Connector[]=[];
      const result = await fetchHistory(signal, value=>{connectors=value;});
      if (mutations !== historyMutations() || mutations.revision !== revision) return;
      const cloud = result.filter(item => !mutations.hidden.has(item.id));
      if (!mounted.current || signal?.aborted || generation.current !== currentGeneration || paused.current) return;
      const eligible=token===getAuthToken()?connectors:[];
      dispatch({kind:"googleConnectors",value:eligible});
      cloudAvailable.current = true;
      for (const conversation of cloud) {
        known.current.add(conversation.id);
        conversation.messages.forEach((message) => acknowledged.current.add(message.id!));
      }
      const ids = new Set(cloud.map((item) => item.id));
      for (const id of Array.from(known.current)) {
        if (!ids.has(id)) known.current.delete(id);
      }
      const local = state.current.conversations.filter((item) => !mutations.hidden.has(item.id) && ((!item.cloud && !known.current.has(item.id)) || ids.has(item.id) ||
        (item.deletionUnconfirmed && item.messages.some(message => !message.synced))));
      const merged = mergeHistory(cloud, local);
      setConversations(merged);
      const restoreInitial = cloudRestoreId.current === state.current.activeConversationId && !state.current.messages.some((message) => message.from === "me");
      const active = (restoreInitial ? cloud[0] : undefined) ?? merged.find((item) => item.id === state.current.activeConversationId);
      cloudRestoreId.current = null;
      if (!state.current.busy && active) {
        setActiveConversationId(active.id);
        setMessages(active.messages.length ? active.messages : initialRef.current ? [initialRef.current] : []);
      }
      if (!active && !state.current.busy &&
          state.current.conversations.some(item => item.id === state.current.activeConversationId && item.deletionUnconfirmed)) {
        setActiveConversationId(crypto.randomUUID());
        setMessages(initialRef.current ? [initialRef.current] : []);
      }
      cache(merged);
      setNotice(null);
    } catch {
      if (mounted.current && !signal?.aborted && generation.current === currentGeneration) setNotice("ดึงแชตจากคลาวด์ไม่ขึ้นแฮะ เปิดอันที่เซฟไว้ในเครื่องนี้ให้ก่อนน้า");
    } finally {
      if (refreshId === refreshCount.current) refreshing.current = false;
      if (mounted.current && !signal?.aborted && generation.current === currentGeneration) setReady(true);
    }
  }, [cache, setConversations, setActiveConversationId, setMessages, setNotice, setReady]);
  useEffect(() => {
    mounted.current = true;
    const mutations = historyMutations();
    const onRemoval = (event: RemovalEvent) => {
      if (mutations !== historyMutations() || paused.current) return;
      const before = state.current;
      const next = applyRemoval(before, event, initialRef.current, before.busy);
      state.current = { ...before, ...next };
      cloudRestoreId.current = null;
      dispatch({ kind: "removal", event, initial: initialRef.current, busy: before.busy, notice: mutations.notice });
      if (before.ready) {
        cache(next.conversations);
        if (next.activeConversationId !== before.activeConversationId)
          try { localStorage.setItem(HISTORY_ACTIVE_KEY, next.activeConversationId); } catch {}
      }
    };
    mutations.listeners.add(onRemoval);
    const controller = new AbortController();
    let cancelInitial: (() => void) | undefined;
    queueMicrotask(() => {
      if (controller.signal.aborted) return;
      dispatch({ kind: "deleteNotice", value: mutations.notice });
      let cached: HistoryConversation[] = [], selected: string | null = null;
      try {
        const raw = JSON.parse(localStorage.getItem(HISTORY_CACHE_KEY) ?? "[]");
        const normalized = normalizeHistory(raw);
        cached = normalized.filter(item => !mutations.hidden.has(item.id));
        if (cached.some(item => item.deletionUnconfirmed))
          dispatch({ kind: "deleteNotice", value: "ยังยืนยันการลบครั้งก่อนไม่ได้ ถ้าแชตยังอยู่ ปัดซ้ายแล้วกดลบค้างเพื่อลองอีกครั้ง" });
        const storedActive = localStorage.getItem(HISTORY_ACTIVE_KEY);
        const index = Array.isArray(raw) ? raw.findIndex((item) => item.id === storedActive) : -1;
        const storedId = normalized[index]?.id;
        selected = storedId && !mutations.hidden.has(storedId) ? storedId : cached[0]?.id ?? null;
        cached.forEach((item) => { if (item.cloud) known.current.add(item.id); item.messages.forEach((message) => { if (message.synced) acknowledged.current.add(message.id!); }); });
      } catch {}
      const id = selected ?? crypto.randomUUID();
      cloudRestoreId.current = selected ? null : id;
      state.current.conversations = cached;
      state.current.activeConversationId = id;
      setConversations(cached); setActiveConversationId(id);
      const existing = cached.find((item) => item.id === id);
      if (existing?.messages.length) setMessages(existing.messages);
      cache(cached);
      setReady(true);
      cancelInitial = scheduleBackgroundWork(() => { void refresh(controller.signal); });
    });
    const retry = () => { void sync().then(() => refresh(controller.signal)); };
    const authChanged=(event:StorageEvent)=>{if(event.key===TOKEN_KEY||event.key===null)dispatch({kind:"googleConnectors",value:[]});};
    window.addEventListener("storage",authChanged);
    window.addEventListener("online", retry); window.addEventListener("focus", retry);
    const timer = window.setInterval(retry, 30_000);
    return () => { mutations.listeners.delete(onRemoval); cancelInitial?.(); window.removeEventListener("storage",authChanged); mounted.current = false; refreshCount.current += 1; refreshing.current = false; controller.abort(); clearInterval(timer); window.removeEventListener("online", retry); window.removeEventListener("focus", retry); };
  }, [cache, refresh, sync, setConversations, setActiveConversationId, setMessages, setReady]);
  useEffect(() => {
    if (!ready || !activeConversationId || paused.current) return;
    cache(conversations);
    try { localStorage.setItem(HISTORY_ACTIVE_KEY, activeConversationId); } catch {}
  }, [conversations, activeConversationId, ready, cache]);
  useEffect(() => {
    if (!ready || paused.current) return;
    const timer = setTimeout(() => { void sync(); }, 300);
    return () => clearTimeout(timer);
  }, [conversations, ready, sync]);
  const pause = useCallback(async () => { paused.current = true; generation.current += 1; await saving.current; }, []);
  const clear = useCallback(() => {
    dispatch({kind:"googleConnectors",value:[]});
    acknowledged.current.clear(); known.current.clear();
    setNotice(null);
    setConversations([]); setActiveConversationId(crypto.randomUUID()); setMessages([]);
    state.current.conversations = [];
    try { localStorage.removeItem(HISTORY_CACHE_KEY); localStorage.removeItem(HISTORY_ACTIVE_KEY); } catch {}
  }, [setConversations, setActiveConversationId, setMessages, setNotice]);
  const removeConversation = useCallback((id: string) => {
    const remaining = state.current.conversations.filter((item) => item.id !== id);
    acknowledged.current.forEach((messageId) => {
      const owner = state.current.conversations.find((item) => item.messages.some((message) => message.id === messageId));
      if (owner?.id === id) acknowledged.current.delete(messageId);
    });
    known.current.delete(id);
    const wasActive = state.current.activeConversationId === id;
    const nextId = wasActive ? crypto.randomUUID() : state.current.activeConversationId;
    setConversations(remaining);
    if (wasActive) {
      setActiveConversationId(nextId);
      setMessages(initialRef.current ? [initialRef.current] : []);
    }
    state.current.conversations = remaining;
    try {
      localStorage.setItem(HISTORY_CACHE_KEY, JSON.stringify(remaining));
      localStorage.setItem(HISTORY_ACTIVE_KEY, nextId);
    } catch {}
  }, [setConversations, setActiveConversationId, setMessages]);
  const deleteConversation = useCallback((id: string): Promise<boolean> => {
    const mutations = historyMutations();
    const pending = mutations.pending.get(id);
    if (pending) return pending;
    const current = state.current;
    const index = current.conversations.findIndex(item => item.id === id);
    if (index < 0 || !mounted.current || !current.ready || current.busy || paused.current) return Promise.resolve(false);
    const original = current.conversations[index];
    // Include the latest acknowledged flags in rollback, even if the next
    // scheduled sync/cache pass has not seen them yet.
    const thread = { ...original, cloud: original.cloud || known.current.has(id), messages: original.messages.map(message => ({
      ...message, synced: message.synced || acknowledged.current.has(message.id!),
    })) };
    return mutations.remove({ thread, index, fallbackId: crypto.randomUUID() }, () => deleteCloudHistory(id));
  }, []);
  const resume = useCallback(() => { paused.current = false; }, []);
  async function reviseHistory(removed: string[] = [], titles: string[] = []) {
    // Discard pre-confirmation GETs and redact the device cache before waiting for the network.
    generation.current++;
    refreshCount.current++;
    refreshing.current = false;
    if (removed.length || titles.length) {
      const ids = new Set(removed);
      const redacted = state.current.conversations.map(thread => ({
        ...thread, title: titles.includes(thread.id) ? "…" : thread.title,
        messages: thread.messages.map(message => message.id && ids.has(message.id)
          ? {...message, text:"[removed]", removed:true, dots:[], synced:true} : message),
      }));
      state.current.conversations = redacted;
      setConversations(redacted);
      const active = redacted.find(thread => thread.id === state.current.activeConversationId);
      if (active) setMessages(active.messages);
      cache(redacted);
    }
    await refresh();
  }
  function setDots(source: string, id: string, dots: HistoryMessage["dots"]) {
    dispatch({ kind: "dots", source, id, dots });
  }
  return { messages, setMessages, reviseHistory, setDots, conversations, googleConnectors, activeConversationId, setActiveConversationId, ready, notice, deleteNotice: view.deleteNotice, deleteConversation, refresh, pause, clear, removeConversation, resume, isCloudConversation: (id: string) => known.current.has(id) };
}
