"use client";
import { getAuthToken } from "@/lib/auth/fetch";
import { HISTORY_ACTIVE_KEY, HISTORY_CACHE_KEY, type HistoryConversation } from "@/lib/chat-history";

export const DELETE_FAILED = "ลบแชตไม่สำเร็จ คืนแชตให้แล้ว ปัดซ้ายแล้วกดลบค้างเพื่อลองอีกครั้ง";
export interface Removal {
  thread: HistoryConversation;
  index: number;
  fallbackId: string | null;
}
export type RemovalEvent = { kind: "hide" | "restore"; removal: Removal };

// Shared only by history hooks in this tab and login. No credentials or deleted
// conversations are persisted here; confirmed IDs suppress late GET responses.
class HistoryMutations {
  constructor(readonly identity: string | null) {}
  hidden = new Set<string>();
  pending = new Map<string, Promise<boolean>>();
  revision = 0;
  notice: string | null = null;
  listeners = new Set<(event: RemovalEvent) => void>();
  private backups = new Map<string, Removal>();
  private writes = new Map<string, Set<Promise<void>>>();

  // Keep an unacknowledged local-only thread recoverable if the document dies
  // between the gesture and the network response. Never replay DELETE on load.
  forCache(rows: HistoryConversation[]): HistoryConversation[] {
    const result = rows.filter(item => !this.hidden.has(item.id));
    for (const { thread, index } of this.backups.values())
      result.splice(Math.min(index, result.length), 0, { ...thread, deletionUnconfirmed: true });
    return result;
  }

  trackAppend(id: string, request: Promise<void>) {
    const writes = this.writes.get(id) ?? new Set<Promise<void>>();
    this.writes.set(id, writes);
    writes.add(request);
    return request.finally(() => {
      writes.delete(request);
      if (!writes.size) this.writes.delete(id);
    });
  }

  remove(removal: Removal, request: () => Promise<void>): Promise<boolean> {
    const { thread } = removal;
    const previous = this.pending.get(thread.id);
    if (previous) return previous;
    if (this.hidden.has(thread.id)) return Promise.resolve(false);
    this.hidden.add(thread.id);
    this.backups.set(thread.id, removal);
    this.notice = null;
    this.revision++;
    const outstanding = [...(this.writes.get(thread.id) ?? [])];
    const result = Promise.allSettled(outstanding).then(async () => {
      // Never retry a destructive request under a different signed-in identity.
      if (this !== historyMutations()) return false;
      try {
        await request();
        if (this !== historyMutations()) return false;
        this.backups.delete(thread.id);
        try {
          const cached: HistoryConversation[] = JSON.parse(localStorage.getItem(HISTORY_CACHE_KEY) ?? "[]");
          if (Array.isArray(cached)) localStorage.setItem(HISTORY_CACHE_KEY, JSON.stringify(cached.filter(item => item.id !== thread.id)));
        } catch { /* The server confirmed; any surviving cache marker is reconciled on load. */ }
        return true;
      } catch {
        this.backups.delete(thread.id);
        this.hidden.delete(thread.id);
        if (this !== historyMutations()) return false;
        this.revision++;
        this.notice = DELETE_FAILED;
        // Even if every hook unmounted during the request, restore the cache.
        try {
          const cached: HistoryConversation[] = JSON.parse(localStorage.getItem(HISTORY_CACHE_KEY) ?? "[]");
          if (Array.isArray(cached)) {
            const previous = cached.findIndex(item => item.id === thread.id);
            if (previous >= 0) cached.splice(previous, 1, thread);
            else cached.splice(Math.min(removal.index, cached.length), 0, thread);
            localStorage.setItem(HISTORY_CACHE_KEY, JSON.stringify(cached));
          }
          if (removal.fallbackId && localStorage.getItem(HISTORY_ACTIVE_KEY) === removal.fallbackId &&
              !cached.find(item => item.id === removal.fallbackId)?.messages.some(message => message.from === "me"))
            localStorage.setItem(HISTORY_ACTIVE_KEY, thread.id);
        } catch { /* Storage is optional; mounted hooks can restore from memory. */ }
        this.listeners.forEach(notify => notify({ kind: "restore", removal }));
        return false;
      }
    }).finally(() => { this.pending.delete(thread.id); });
    this.pending.set(thread.id, result);
    this.listeners.forEach(notify => notify({ kind: "hide", removal }));
    return result;
  }
}

let current: HistoryMutations | undefined;
export function historyMutations(): HistoryMutations {
  const identity = getAuthToken();
  if (!current || current.identity !== identity) current = new HistoryMutations(identity);
  return current;
}
