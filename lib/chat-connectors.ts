export const CONNECTORS = {
  tasks: { name: "Google Tasks", endpoint: "/api/google/tasks", page: "/integrations/google-tasks" },
  calendar: { name: "Google Calendar", endpoint: "/api/google/workspace/calendar", page: "/integrations/workspace/calendar" },
  gmail: { name: "Gmail", endpoint: "/api/google/workspace/gmail", page: "/integrations/workspace/gmail" },
} as const;
export type Connector = keyof typeof CONNECTORS;
export type ConnectorIntent =
  | {kind:"choose"}
  | {kind:"read"; product:Connector}
  | {kind:"manage"; product:Connector}
  | {kind:"calendar-date"; product:"calendar"; window:"today"|"next7"|"afterToday7"|"tomorrow"|"week"};

export function connectorKeys(input: unknown): Connector[] {
  if (!Array.isArray(input)) return [];
  return (Object.keys(CONNECTORS) as Connector[]).filter(product=>input.includes(product));
}

// Deliberately tiny, whole-turn allowlist. No model tool dispatcher, no interpolation,
// no searching for trigger words in pasted email, quoted speech, follow-ups, or photos.
export function connectorIntent(input: string): ConnectorIntent | null {
  if (input.length>140 || /[\r\n`"“”]/.test(input)) return null;
  const t=input.trim().toLowerCase().replace(/[?!？。]+$/, "").trim().replace(/\s+/g," ")
    .replace(/^(?:ช่วย|please )\s*/,"").replace(/(?:\s*(?:ให้หน่อย|หน่อย(?:นะ)?|ครับ|ค่ะ|คะ|please))+$/,"").trim();
  if (/^(?:\/connectors|mcp|(?:show (?:my )?)?(?:google )?connectors|what(?: is|'s) connected|ดู(?:ตัวเชื่อมต่อ|การเชื่อมต่อ|คอนเน็กเตอร์|connector)|ต่อ(?:แอป|อะไร)ไว้บ้าง|เชื่อมอะไรอยู่|ดู google|ดูงาน|ดูงานกับเมล(?:ล่าสุด)?|show my tasks and (?:my )?(?:email|mail)|อีเมล|gmail|google tasks|google calendar)$/.test(t)) return {kind:"choose"};
  if (/^(?:\/tasks|(?:show|list) (?:my )?(?:open )?google tasks|ดู(?:งาน ?google tasks|รายการงาน ?google tasks|งานที่ค้าง)|ขอดู(?:งาน|รายการงาน) ?google tasks|มีงานอะไรค้างบ้าง)$/.test(t)) return {kind:"read",product:"tasks"};
  if (/^(?:\/gmail|(?:show|read|check) (?:my )?(?:latest|recent) (?:gmail|emails?|mail)(?: inbox)?|latest (?:gmail|emails?)|(?:ดู|เช็ก|เช็ค|อ่าน)(?:เมล|อีเมล)ล่าสุด|เมลล่าสุด|ขอดู(?:เมล|อีเมล)ล่าสุด|gmail ล่าสุด)$/.test(t)) return {kind:"read",product:"gmail"};
  if (/^(?:\/calendar|(?:show|list) (?:my )?google calendar|ดู(?:ปฏิทิน|นัดหมาย) ?google calendar|ดูปฏิทิน)$/.test(t)) return {kind:"read",product:"calendar"};
  // Explicit calendar questions still count with colloquial Thai endings.
  if (/^(?:วันนี้ ?(?:เรา|ฉัน|ผม)?มีนัด(?:หมาย)?(?:อะไร(?:บ้าง)?|ไหม|มั้ย)?|(?:เรา|ฉัน|ผม)?มีนัดอะไร(?:บ้าง)? ?วันนี้)\s*(?:เหรอ|หรอ|หรือเปล่า|รึเปล่า|ไหม|มั้ย|นะ|อะ|อ่ะ|อ่อ|อะเหรอ|อ่ะเหรอ)?\s*(?:ครับ|คะ|ค่ะ|จ๊ะ|จ้า|สิ|ซิ)?$/.test(t)) return {kind:"calendar-date",product:"calendar",window:"today"};
  if (/^(?:\/calendar other|(?:มีนัด(?:หมาย)?อะไร(?:บ้าง)? ?วันอื่น|วันอื่น ?(?:เรา|ฉัน|ผม)?มีนัด(?:หมาย)?(?:อะไร(?:บ้าง)?)?)(?:ไหม|มั้ย|หรือเปล่า|รึเปล่า|เหรอ|หรอ|บ้าง)?\s*(?:นะ|ครับ|คะ|ค่ะ|จ๊ะ|จ้า|สิ|ซิ)?)$/.test(t)) return {kind:"calendar-date",product:"calendar",window:"afterToday7"};
  if (/^(?:\/calendar today|what(?:'s| is) on my calendar today|today(?:'s)? (?:calendar|agenda)|show today(?:'s)? (?:calendar|appointments)|วันนี้มีนัด(?:อะไร|ไหม|มั้ย|อะไรบ้าง)|ดู(?:นัด|ปฏิทิน)(?:ของ)?วันนี้)$/.test(t)) return {kind:"calendar-date",product:"calendar",window:"today"};
  if (/^(?:\/calendar next7|calendar next 7 days|(?:show )?(?:my )?(?:calendar|appointments) (?:for the )?next 7 days|ดู(?:นัดหมาย|ปฏิทิน) ?7 ?วันข้างหน้า)$/.test(t)) return {kind:"calendar-date",product:"calendar",window:"next7"};
  if (/^(?:\/calendar tomorrow|tomorrow(?:'s)? (?:calendar|agenda)|what(?:'s| is) on my calendar tomorrow|พรุ่งนี้มีนัด(?:อะไร|ไหม|มั้ย|อะไรบ้าง)|ดู(?:นัด|ปฏิทิน)(?:ของ)?พรุ่งนี้)$/.test(t)) return {kind:"calendar-date",product:"calendar",window:"tomorrow"};
  if (/^(?:\/calendar week|this week(?:'s)? (?:calendar|agenda)|show this week(?:'s)? (?:calendar|appointments)|(?:สัปดาห์นี้|อาทิตย์นี้)มีนัด(?:อะไร|ไหม|มั้ย|อะไรบ้าง)|ดู(?:นัด|ปฏิทิน)(?:ของ)?(?:สัปดาห์นี้|อาทิตย์นี้))$/.test(t)) return {kind:"calendar-date",product:"calendar",window:"week"};
  if (/^(?:\/gmail send|send (?:a |an )?(?:gmail|email)|draft (?:a |an )?email|ส่ง(?:อี)?เมล|ร่าง(?:อี)?เมล)$/.test(t)) return {kind:"manage",product:"gmail"};
  if (/^(?:\/tasks add|add (?:a )?task|create (?:a )?task|เพิ่ม(?:งาน|ทาสก์)|สร้าง(?:งาน|ทาสก์))$/.test(t)) return {kind:"manage",product:"tasks"};
  if (/^(?:\/calendar add|add (?:an? )?(?:calendar )?event|create (?:an? )?(?:calendar )?event|เพิ่ม(?:นัด|นัดหมาย)|สร้าง(?:นัด|นัดหมาย))$/.test(t)) return {kind:"manage",product:"calendar"};
  return null;
}

export type ConnectorRow = { title: string; date?: string };
export type ConnectorRows = { rows: ConnectorRow[]; more: boolean };
type UnknownObject = Record<string, unknown>;
const obj = (value:unknown): UnknownObject|null => value && typeof value==="object" && !Array.isArray(value)?value as UnknownObject:null;
const dateLabel=(value:unknown): string|undefined => typeof value==="string" && /^\d{4}-\d{2}-\d{2}(?:T[0-9:.+-]+Z?)?$/.test(value) && value.length<=44?value:undefined;
export function projectConnectorRows(product:Connector, response:unknown): ConnectorRows|null {
  const data=obj(response);
  if (data?.connected!==true) return null;
  const records=product==="tasks"?data.tasks:data.items;
  if (!Array.isArray(records) || records.length>(product==="calendar"?10:5)) return null;
  const rows: ConnectorRow[] = [];
  for (const record of records) {
    const r=obj(record);
    if (!r || typeof r.title !== "string") return null;
    const date=dateLabel(product==="calendar" ? r.start : product==="tasks" ? (r.scheduledDate ?? r.dueDate) : r.date);
    rows.push({title:r.title.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g," ").trim().slice(0,200)||"—", ...(date?{date}:{})});
  }
  return {rows,more:data.moreAvailable===true};
}
