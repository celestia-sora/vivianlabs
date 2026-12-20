import { authFetch } from "@/lib/auth/fetch";
import { connectorKeys, type Connector } from "./chat-connectors.ts";
import type { HistoryConversation, HistoryMessage } from "@/lib/chat-history";

export class HistoryRequestError extends Error {
  constructor(message: string, public status: number) {
    super(message);
  }
}

async function requestHistory(url: string, init: RequestInit = {}) {
  const response = await authFetch(url, { ...init, cache: "no-store", signal: init.signal ? AbortSignal.any([init.signal, AbortSignal.timeout(15_000)]) : AbortSignal.timeout(15_000) });
  const data = await response.json();
  if (!response.ok) throw new HistoryRequestError(data.error ?? "Chat history is temporarily unavailable.", response.status);
  return data;
}
export async function fetchHistory(signal?: AbortSignal, onConnectorAvailability?: (products: Connector[]) => void): Promise<HistoryConversation[]> {
  const result: HistoryConversation[] = [];
  let offset: number | null = 0;
  while (offset !== null) {
    const page = await requestHistory(`/api/conversations?offset=${offset}`, { signal });
    if (offset===0) onConnectorAvailability?.(connectorKeys(page.connectorAvailability));
    result.push(...page.conversations);
    offset = page.nextOffset;
  }
  for (const conversation of result) {
    let after: string | null = "0";
    while (after !== null) {
      const page = await requestHistory(`/api/conversations?id=${conversation.id}&after=${after}`, { signal });
      conversation.messages.push(...page.messages.map((message: HistoryMessage) => ({ ...message, synced: true })));
      after = page.nextCursor;
    }
    conversation.messages.sort((a, b) => Date.parse(a.timestamp ?? "") - Date.parse(b.timestamp ?? ""));
    conversation.cloud = true;
  }
  return result;
}
export async function fetchSavedChatReply(conversationId: string, replyId: string, signal: AbortSignal): Promise<HistoryMessage | null> {
  try {
    const params = new URLSearchParams({ id: conversationId, reply: replyId });
    const data = await requestHistory(`/api/conversations?${params}`, { signal });
    return data.reply?.id === replyId && data.reply.from === "vivian" && typeof data.reply.text === "string" && data.reply.text.trim()
      ? data.reply as HistoryMessage : null;
  } catch (error) {
    if (error instanceof HistoryRequestError && error.status === 404) return null;
    throw error;
  }
}

export async function appendHistory(conversation: HistoryConversation, messages: HistoryMessage[], create: boolean): Promise<void> {
  await requestHistory("/api/conversations", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: conversation.id, title: conversation.title, messages, create }) });
}
export async function deleteCloudHistory(id: string): Promise<void> {
  await requestHistory(`/api/conversations?id=${encodeURIComponent(id)}`, { method: "DELETE" });
}
