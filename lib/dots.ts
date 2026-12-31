import type { HistoryConversation, HistoryMessage } from "./chat-history";

export interface Segment { topic: string; quote: string }
export interface DotRow {
  source: string;
  message: HistoryMessage;
  segments: Segment[];
  divider: boolean;
}

export function cleanTopic(input: unknown): string {
  if (typeof input !== "string") return "";
  const name = input.trim().normalize("NFC");
  return /^[\p{L}\p{N}][\p{L}\p{M}\p{N} .+#&()/-]{0,47}$/u.test(name) ? name : "";
}

// A model can select evidence, never invent user statements.
export function validateSegments(input: unknown, text: string): Segment[] {
  if (!Array.isArray(input)) return [];
  const result = new Map<string, Segment>();
  for (const value of input.slice(0, 6)) {
    const topic = cleanTopic(value?.topic);
    const quote = typeof value?.quote === "string" ? value.quote.trim() : "";
    if (topic && quote && quote.length <= 320 && text.includes(quote))
      result.set(topic.toLowerCase(), { topic, quote });
  }
  return [...result.values()];
}

const rules: [string, RegExp][] = [
  ["Vivian", /vivian|วิเวียน/i],
  ["Development", /เว็บไซต์|โปรแกรม|เขียนโค้ด|ฐานข้อมูล|\b(?:react|python|website|database|typescript|coding)\b/i],
  ["Travel", /เที่ยว|ทริป|เดินทาง|ญี่ปุ่น|โตเกียว|\b(?:flight|travel|trip|tokyo|japan)\b/i],
  ["Food", /อาหาร|ทำกับข้าว|มื้อเย็น|กินอะไร|\b(?:food|recipe|lunch|dinner)\b/i],
  ["Health", /สุขภาพ|นอน|ปวดหัว|ออกกำลัง|\b(?:sleep|health|exercise|headache)\b/i],
  ["Work", /ประชุม|ลูกค้า|สัมภาษณ์งาน|\b(?:meeting|client|interview)\b/i],
  ["Finance", /ลงทุน|หุ้น|งบประมาณ|\b(?:budget|investment|stocks)\b/i],
];

export function detectSegments(text: string): Segment[] {
  const parts = text.slice(0, 2400).split(/[\n,!?。]|(?:แล้วก็|พรุ่งนี้|จน|และ|\band\b)/i);
  return rules.flatMap(([topic, pattern]) => {
    const quote = parts.find(part => pattern.test(part))?.trim().slice(0, 320);
    return quote ? [{ topic, quote }] : [];
  }).slice(0, 6);
}

export function focusedSegments(text: string, focus: string): Segment[] {
  const detected = detectSegments(text);
  const key = focus.toLowerCase();
  const match = detected.find(s => s.topic.toLowerCase() === key);
  return [{ topic: focus, quote: match?.quote ?? text.slice(0, 320) },
    ...detected.filter(s => s !== match)].slice(0, 6);
}

export function buildDots(threads: HistoryConversation[]) {
  const counts = new Map<string, number>();
  const explicit = new Set<string>();
  const names = new Map<string, string>();
  const rows: DotRow[] = [];
  for (const thread of threads) {
    let segments: Segment[] = [];
    for (const message of thread.messages) {
      if (message.removed) { segments = []; continue; }
      if (message.from === "me") {
        segments = (message.dots ? validateSegments(message.dots, message.text) : detectSegments(message.text)).map(segment => {
          const key = segment.topic.toLowerCase();
          const topic = names.get(key) ?? segment.topic;
          names.set(key, topic);
          counts.set(topic, (counts.get(topic) ?? 0) + 1);
          if (message.dots || message.text.length >= 36) explicit.add(topic);
          return { ...segment, topic };
        });
      }
      rows.push({ source: thread.id, message, segments, divider: false });
    }
  }
  const time = (row: DotRow) => Date.parse(row.message.timestamp ?? "") || 0;
  rows.sort((a, b) => time(a) - time(b));
  const topics = new Map<string, { count: number; latest: string; related: Set<string> }>();
  let previous: DotRow | undefined;
  for (const row of rows) {
    row.segments = row.segments.filter(({ topic }) => explicit.has(topic) || counts.get(topic)! > 1);
    if (row.message.from !== "me") continue;
    row.divider = !previous || previous.source !== row.source || time(row) - time(previous) > 1800000 ||
      previous.segments.map(s => s.topic).join("|") !== row.segments.map(s => s.topic).join("|");
    previous = row;
    for (const { topic, quote } of row.segments) {
      const related = topics.get(topic)?.related ?? new Set<string>();
      for (const other of row.segments) if (other.topic !== topic) related.add(other.topic);
      topics.delete(topic);
      topics.set(topic, { count: counts.get(topic)!, latest: quote, related });
    }
  }
  return { rows, topics };
}

const decision = /ตกลง(?:ว่า|ใช้|เลือก)|ตัดสินใจ|ข้อสรุป|สรุปว่า|เลือกใช้|ล็อกข้อ|\b(decided|agreed|approved|chosen)\b/i;
const task = /ต้องทำ|ยังไม่ได้|งานค้าง|อย่าลืม|นัด|ต้องไป|รอแก้|\b(todo|pending|need to|remind me)\b/i;

export function dotHighlights(rows: DotRow[], topic: string) {
  const decisions = new Set<string>();
  const tasks = new Set<string>();
  let episodes = 0;
  for (const row of rows) {
    if (row.message.from !== "me") continue;
    const quote = row.segments.find(s => s.topic === topic)?.quote;
    if (!quote) continue;
    if (row.divider) episodes++;
    if (decision.test(quote)) decisions.add(quote);
    if (task.test(quote)) tasks.add(quote);
  }
  return { episodes, decisions: [...decisions].slice(-3).reverse(), tasks: [...tasks].slice(-3).reverse() };
}

function excerpt(row: DotRow, wanted: Set<string>) {
  if (row.message.from !== "me" || !wanted.size) return row.message;
  const quotes = row.segments.filter(s => wanted.has(s.topic)).map(s => s.quote);
  return quotes.length ? { ...row.message, text: [...new Set(quotes)].join(" · ") } : row.message;
}

// Preserve the original turn for retries. Calendar queries follow the device time zone.
export function dotContext(rows: DotRow[], current: HistoryMessage, focus: string | null): HistoryMessage[] {
  const past = rows.filter(row => row.message.id !== current.id);
  const query = current.text.toLowerCase();
  const wanted = new Set(focus ? [focus] : detectSegments(query).map(s => s.topic));
  if (!focus) {
    for (const row of past) for (const {topic} of row.segments) {
      if (topic.length >= 3 && query.includes(topic.toLowerCase())) wanted.add(topic);
    }
  }
  const yesterday = /เมื่อวาน|\byesterday\b/i.test(query);
  const pending = /งานค้าง|ค้างอยู่|เหลืออะไร|\b(pending|todo)\b/i.test(query);
  const decisions = /ตกลงอะไร|ข้อสรุป|ตัดสินใจ|\b(decisions?|decided)\b/i.test(query);
  const intent = pending ? task : decisions ? decision : null;
  const date = new Date(current.timestamp ?? Date.now());
  date.setDate(date.getDate() - 1);
  const matches = (row: DotRow) => row.segments.some(s => wanted.has(s.topic));
  const pool = focus ? past.filter(matches) : past;
  if (yesterday || intent) {
    const relevant = pool.filter(row => row.message.from === "me" && (!wanted.size || matches(row))
      && (!yesterday || new Date(row.message.timestamp ?? "").toDateString() === date.toDateString())
      && (!intent || intent.test(excerpt(row, wanted).text)));
    if (relevant.length) return [...relevant.slice(-8).map(row => excerpt(row, wanted)), current];
  }
  if (focus) return [...pool.slice(-8).map(row => excerpt(row, wanted)), current];
  const relevant = past.slice(0, -4).filter(row => row.message.from === "me" && matches(row)).slice(-4);
  const recent = past.slice(relevant.length ? -4 : -12);
  return [...relevant.map(row => excerpt(row, wanted)), ...recent.map(row => row.message), current];
}
