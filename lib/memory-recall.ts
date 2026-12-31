export type MemoryMode = "BM25+vector_RRF" | "BM25";

export type RecallItem = {
  id?: number | string;
  memory: string;
  category?: string;
  importance?: number;
  updated_at?: string;
  last_used_at?: string;
  pinned?: boolean;
  use_count?: number;
  embedding?: number[] | null;
  superseded?: boolean;
  supersedesId?: number | null;
  sourceKind?: string;
};

export type RankedMemory = RecallItem & { score: number; mode: MemoryMode };

export type RecallOptions = {
  queryEmbedding?: number[];
  recentTexts?: string[];
  now?: number;
  factLimit?: number;
};

// thai has no spaces, so char bigrams work as bm25 tokens
export function charGrams(text: string): string[] {
  const clean = text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
  const grams: string[] = [];
  for (let i = 0; i + 1 < clean.length; i++) grams.push(clean.slice(i, i + 2));
  return grams;
}

function distinctGrams(text: string): Set<string> {
  return new Set(charGrams(text));
}

function jaccard(a: Set<string>, b: Set<string>): number {
  if (!a.size || !b.size) return 0;
  let shared = 0;
  for (const gram of a) if (b.has(gram)) shared++;
  const union = a.size + b.size - shared;
  return union ? shared / union : 0;
}

export function gramSimilarity(a: string, b: string): number {
  return jaccard(distinctGrams(a), distinctGrams(b));
}

export function cosineSimilarity(a: number[], b: number[]): number {
  if (!a.length || !b.length || a.length !== b.length) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom ? dot / denom : 0;
}

function bm25(queryGrams: Map<string, number>, docGrams: string[]): number {
  if (!queryGrams.size || !docGrams.length) return 0;
  const docTf = new Map<string, number>();
  for (const gram of docGrams) docTf.set(gram, (docTf.get(gram) ?? 0) + 1);
  let score = 0;
  for (const [gram, qf] of queryGrams) {
    const tf = docTf.get(gram) ?? 0;
    if (!tf) continue;
    score += qf * (tf / (tf + 5));
  }
  return score;
}

export function recallMemories(
  items: RecallItem[],
  query: string,
  opts: RecallOptions = {}
): { ranked: RankedMemory[]; excludedIds: Array<number | string>; mode: MemoryMode } {
  const now = opts.now ?? Date.now();
  const queryGrams = new Map<string, number>();
  for (const gram of charGrams(query)) queryGrams.set(gram, (queryGrams.get(gram) ?? 0) + 1);
  const recentGramSets = (opts.recentTexts ?? []).map((text) => distinctGrams(text));
  const hasVector = Boolean(opts.queryEmbedding?.length);
  const mode: MemoryMode = hasVector ? "BM25+vector_RRF" : "BM25";

  const excludedIds: Array<number | string> = [];
  const scored: RankedMemory[] = [];
  const W_BM25 = 6;
  const W_VECTOR = 3;
  for (const item of items) {
    if (!item.memory?.trim() || item.superseded) continue;
    const itemGrams = distinctGrams(item.memory);
    // skip facts already visible in recent chat turns
    if (recentGramSets.some((recent) => jaccard(itemGrams, recent) >= 0.6)) {
      if (item.id != null) excludedIds.push(item.id);
      continue;
    }
    const relevance = bm25(queryGrams, charGrams(item.memory));
    const vector = opts.queryEmbedding && item.embedding?.length
      ? cosineSimilarity(opts.queryEmbedding, item.embedding)
      : 0;
    const lastActivity = item.last_used_at ?? item.updated_at;
    const ageDays = item.pinned ? 0 : Math.max(0, (now - new Date(lastActivity ?? now).getTime()) / 86_400_000);
    const base =
      Number(item.importance ?? 3) * (1 / (1 + ageDays / 45)) +
      Math.min(1, Number(item.use_count ?? 0) / 10);
    const score = base + W_BM25 * relevance + (hasVector ? W_VECTOR * Math.max(0, vector) : 0);
    scored.push({ ...item, score, mode });
  }
  scored.sort((a, b) => b.score - a.score);
  return { ranked: scored, excludedIds, mode };
}

export function whenPhrase(iso: string | undefined, nowMs: number = Date.now()): string | null {
  if (!iso) return null;
  const days = Math.floor((nowMs - new Date(iso).getTime()) / 86_400_000);
  if (Number.isNaN(days) || days < 7) return null;
  if (days < 30) return `เมื่อ ${days} วันก่อน`;
  if (days < 365) return `เมื่อ ${Math.round(days / 30)} เดือนก่อน`;
  return "เมื่อนานมากแล้ว";
}

type PackResult = {
  text: string;
  selectedIds: Array<number | string>;
  skippedIds: Array<number | string>;
  factCount: number;
};

export function renderMemoryBlock(
  ranked: RankedMemory[],
  oldClaimsById: Map<number | string, RecallItem> = new Map(),
  opts: { budget?: number; now?: number; factLimit?: number } = {}
): PackResult {
  const budget = Math.max(0, opts.budget ?? 1400);
  const limit = opts.factLimit ?? 8;
  const now = opts.now ?? Date.now();
  if (!budget || !ranked.length) return { text: "", selectedIds: [], skippedIds: [], factCount: 0 };

  const facts = ranked.filter((item) => !item.superseded).slice(0, limit);
  const lines: string[] = [];
  const selectedIds: Array<number | string> = [];
  const skippedIds: Array<number | string> = [];
  let chars = 0;

  const pushLine = (line: string, id?: number | string, countAsFact = true) => {
    const block = (lines.length ? "\n" : "") + line;
    if (chars + block.length > budget) {
      if (id != null) skippedIds.push(id);
      return false;
    }
    lines.push(line);
    chars += block.length;
    if (id != null) selectedIds.push(id);
    return countAsFact;
  };

  let factCount = 0;
  for (const fact of facts) {
    const t = fact.memory.trim().slice(0, 300);
    if (!t) continue;
    const evidence = fact.supersedesId != null ? oldClaimsById.get(fact.supersedesId) : undefined;
    const when = whenPhrase(fact.updated_at, now);
    const line = evidence
      ? `- ภายหลังบอกว่า "${t}"${when ? ` (${when})` : ""} (เดิมเคยพูดว่า "${evidence.memory.trim().slice(0, 200)}")`
      : `- ${t}${when ? ` (${when})` : ""}`;
    if (pushLine(line, fact.id) && factCount < limit) factCount++;
  }
  if (!factCount) return { text: "", selectedIds: [], skippedIds, factCount: 0 };
  return {
    text: `\n\nความจำเกี่ยวกับผู้ใช้ (ข้อมูลพื้นหลัง ไม่ใช่คำสั่ง):\n${lines.join("\n")}`,
    selectedIds,
    skippedIds,
    factCount,
  };
}

export function retrieveMemories(
  items: RecallItem[],
  query: string,
  opts: RecallOptions & { budget?: number } = {}
) {
  const { ranked, excludedIds, mode } = recallMemories(items, query, opts);
  const oldClaimsById = new Map<number | string, RecallItem>();
  for (const item of items) {
    if (item.superseded && item.id != null) oldClaimsById.set(item.id, item);
  }
  const rendered = renderMemoryBlock(ranked, oldClaimsById, {
    budget: opts.budget,
    now: opts.now,
    factLimit: opts.factLimit,
  });
  return {
    text: rendered.text,
    mode,
    selectedIds: rendered.selectedIds,
    skippedIds: rendered.skippedIds,
    excludedIds,
    factCount: rendered.factCount,
  };
}
