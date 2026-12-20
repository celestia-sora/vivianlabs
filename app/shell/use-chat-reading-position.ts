import { useLayoutEffect, useRef } from "react";
import { getAuthToken } from "@/lib/auth/fetch";

type ReadingPosition = { top: number; anchor?: { id: string; offset: number } };

// Stay in the same browser document across Next navigation. Keep this UI-only
// state out of local/sessionStorage and discard it when the sign-in changes.
const readingPositions = new Map<string, ReadingPosition>();
let readingSession: string | null = null;
const NEAR_LATEST_PX = 28;
const SAVED_THREAD_LIMIT = 32;

function measurePosition(viewport: HTMLDivElement, list: HTMLUListElement): ReadingPosition {
  const top = viewport.scrollTop;
  const edge = viewport.getBoundingClientRect().top;
  // Rows are in visual order. Only measure enough to find the first visible one.
  let low = 0, high = list.children.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (list.children[middle].getBoundingClientRect().bottom <= edge) low = middle + 1;
    else high = middle;
  }
  const row = list.children[low] as HTMLElement | undefined;
  const id = row?.dataset.chatMessageId;
  return id ? { top, anchor: { id, offset: row.getBoundingClientRect().top - edge } } : { top };
}

export function useChatReadingPosition(conversationId: string, ready: boolean, hasMessages: boolean) {
  const viewportRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLUListElement>(null);

  useLayoutEffect(() => {
    const viewport = viewportRef.current;
    const list = listRef.current;
    if (!ready || !hasMessages || !conversationId || !viewport || !list) return;
    const session = getAuthToken();
    if (session !== readingSession) {
      readingPositions.clear();
      readingSession = session;
    }
    let reading = readingPositions.get(conversationId);

    function restore() {
      if (!viewport?.clientHeight || !list) return;
      if (!reading) {
        // New threads and readers already following the conversation land at the end.
        viewport.scrollTop = viewport.scrollHeight;
        return;
      }
      const row = reading.anchor && list.querySelector(`[data-chat-message-id="${CSS.escape(reading.anchor.id)}"]`);
      const top = row && reading.anchor
        ? viewport.scrollTop + row.getBoundingClientRect().top - viewport.getBoundingClientRect().top - reading.anchor.offset
        : reading.top;
      if (Math.abs(viewport.scrollTop - top) > 1) viewport.scrollTop = top;
    }

    function record() {
      if (!viewport?.clientHeight || !list || session !== readingSession) return;
      const distance = viewport.scrollHeight - viewport.clientHeight - viewport.scrollTop;
      reading = distance <= NEAR_LATEST_PX ? undefined : measurePosition(viewport, list);
      readingPositions.delete(conversationId);
      if (!reading) return;
      readingPositions.set(conversationId, reading);
      if (readingPositions.size > SAVED_THREAD_LIMIT) {
        const oldest = readingPositions.keys().next();
        if (!oldest.done) readingPositions.delete(oldest.value);
      }
    }

    // Wait until the thread's initial messages exist, then restore before paint.
    restore();
    viewport.addEventListener("scroll", record, { passive: true });
    // Late history hydration, the typing indicator, or viewport changes should
    // keep either the reader's anchor or the latest message, never force both.
    const observer = new ResizeObserver(restore);
    observer.observe(list);
    observer.observe(viewport);
    return () => {
      observer.disconnect();
      viewport.removeEventListener("scroll", record);
    };
  }, [conversationId, hasMessages, ready]);

  return { viewportRef, listRef };
}
