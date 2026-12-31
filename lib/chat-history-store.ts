import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { historyUuid, type HistoryMessage } from "@/lib/chat-history";

export class HistoryError extends Error {
  constructor(message: string, public status = 400) { super(message); }
}
export interface HistoryWrite { id: string; title: string; messages: HistoryMessage[]; create: boolean }

function normalizeUserKey(userKey: string): string {
  const trimmed = userKey.trim();
  if (!trimmed) throw new HistoryError("Invalid conversation identity.", 400);
  return trimmed;
}

export function validateHistoryWrite(value: unknown): HistoryWrite {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new HistoryError("Invalid conversation.");
  const body = value as Record<string, unknown>;
  if (!historyUuid(body.id) || typeof body.title !== "string" || !body.title.trim() || body.title.length > 80 || !Array.isArray(body.messages) || !body.messages.length || body.messages.length > 100 || typeof body.create !== "boolean") throw new HistoryError("Invalid conversation.");
  const messages = body.messages as HistoryMessage[];
  if (messages.some((message) => !message || !historyUuid(message.id) || !["me", "vivian"].includes(message.from) || typeof message.text !== "string" || !message.text.trim() || message.text.length > 16000 || typeof message.timestamp !== "string" || !Number.isFinite(Date.parse(message.timestamp)))) throw new HistoryError("Invalid conversation messages.");
  if (new Set(messages.map((message) => message.id)).size !== messages.length) throw new HistoryError("Duplicate message IDs.");
  return { id: body.id, title: body.title.trim(), messages, create: body.create };
}

export async function saveHistory(db: SupabaseClient, input: HistoryWrite, userKey = "default"): Promise<void> {
  const ownerKey = normalizeUserKey(userKey);
  const { error } = await db.rpc("vivian_save_conversation", {
    p_id: input.id,
    p_title: input.title,
    p_create: input.create,
    p_user_key: ownerKey,
    p_messages: input.messages.map((message) => ({ id: message.id, role: message.from === "me" ? "user" : "assistant", content: message.text, created_at: message.timestamp })),
  });
  if (error) {
    if (error.code === "P0002") throw new HistoryError("Conversation no longer exists. Start a new conversation.", 409);
    if (error.code === "42501") throw new HistoryError("Conversation not found.", 404);
    throw new HistoryError("Chat history is temporarily unavailable.", 503);
  }
}

export async function deleteHistory(db: SupabaseClient, id: string, userKey = "default"): Promise<void> {
  if (!historyUuid(id)) throw new HistoryError("Invalid conversation ID.");
  const ownerKey = normalizeUserKey(userKey);
  const { error } = await db.from("conversations").delete().eq("id", id).eq("user_key", ownerKey);
  if (error) throw new HistoryError("Chat history is temporarily unavailable.", 503);
}

export async function listHistory(db: SupabaseClient, offset: number, userKey = "default") {
  const ownerKey = normalizeUserKey(userKey);
  const { data, error } = await db.from("conversations").select("id,title,updated_at").eq("user_key", ownerKey).order("updated_at", { ascending: false }).order("id").range(offset, offset + 49);
  if (error) throw new HistoryError("Chat history is temporarily unavailable.", 503);
  return { conversations: (data ?? []).map((row) => ({ id: row.id, title: row.title, updatedAt: Date.parse(row.updated_at), messages: [] })), nextOffset: data?.length === 50 ? offset + 50 : null };
}

async function assertConversationOwner(db: SupabaseClient, id: string, userKey: string): Promise<void> {
  if (!historyUuid(id)) throw new HistoryError("Invalid conversation ID.");
  const { data, error } = await db.from("conversations").select("id").eq("id", id).eq("user_key", normalizeUserKey(userKey)).maybeSingle();
  if (error) throw new HistoryError("Chat history is temporarily unavailable.", 503);
  if (!data) throw new HistoryError("Conversation not found.", 404);
}

export async function readSavedChatReply(db: SupabaseClient, id: string, replyId: string, userKey: string): Promise<HistoryMessage | null> {
  if (!historyUuid(replyId)) throw new HistoryError("Invalid reply ID.");
  await assertConversationOwner(db, id, userKey);
  const { data, error } = await db.from("messages").select("client_message_id,content,created_at")
    .eq("conversation_id", id).eq("client_message_id", replyId).eq("role", "assistant").maybeSingle();
  if (error) throw new HistoryError("Chat history is temporarily unavailable.", 503);
  return data ? { id: data.client_message_id, from: "vivian", text: data.content, timestamp: data.created_at, synced: true } : null;
}

export async function readHistory(db: SupabaseClient, id: string, after: string, userKey = "default") {
  await assertConversationOwner(db, id, userKey);
  const table = db.from("messages");
  const query = process.env.MEMORY_LIFECYCLE === "1"
    ? table.select("id,client_message_id,role,content,created_at,dots,removed")
    : process.env.MEMORY_DOTS === "1"
    ? table.select("id,client_message_id,role,content,created_at,dots")
    : table.select("id,client_message_id,role,content,created_at");
  const { data, error } = await query.eq("conversation_id", id).gt("id", after).order("id").limit(100);
  if (error) throw new HistoryError("Chat history is temporarily unavailable.", 503);
  return { messages: (data ?? []).map((row) => ({ id: row.client_message_id, ...("removed" in row && row.removed ? { removed: true } : {}), ...("dots" in row && Array.isArray(row.dots) ? { dots: row.dots } : {}), from: row.role === "user" ? "me" : "vivian", text: row.content, timestamp: row.created_at })), nextCursor: data?.length === 100 ? String(data.at(-1)!.id) : null };
}

export async function assignDots(db: SupabaseClient, userKey: string, id: string, messageId: string,
  topics: string[], evidence?: unknown): Promise<void> {
  if (!historyUuid(messageId)) throw new HistoryError("Invalid message ID.");
  await assertConversationOwner(db, id, userKey);
  const match = { conversation_id: id, client_message_id: messageId, role: "user" };
  const { data, error } = await db.from("messages").select("content").match(match).maybeSingle();
  if (error) throw new HistoryError("History unavailable.", 503);
  if (!data) throw new HistoryError("Message not found.", 404);
  const dots = topics.map((topic, i) => {
    const item = Array.isArray(evidence) ? evidence[i] : null;
    if (evidence === undefined) return { topic, quote: data.content.slice(0, 320) };
    if (item?.topic !== topic || typeof item.quote !== "string" || !item.quote.trim() ||
      item.quote.length > 320 || !data.content.includes(item.quote)) throw new HistoryError("Invalid topic evidence.");
    return { topic, quote: item.quote };
  });
  const result = await db.from("messages").update({ dots }).match(match).select("id").single();
  if (result.error) throw new HistoryError("Could not update topics.", 503);
}
