type Source = { id: number; content: string; created_at: string };
const day = 86400000;
const weekday = ["อาทิตย์","จันทร์","อังคาร","พุธ","พฤหัส","ศุกร์","เสาร์"];
const english = ["sunday","monday","tuesday","wednesday","thursday","friday","saturday"];

// Use calendar dates in the device time zone. Never expose arbitrary message text on open.
export function followup(rows: Source[], zone: string, now = new Date()) {
  const fmt = new Intl.DateTimeFormat("sv-SE", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" });
  const local = (value: Date) => Date.parse(fmt.format(value) + "T00:00:00Z");
  const today = local(now);
  const seen = new Set<string>();
  const practice = new Map<number,number>();
  for (const row of rows) {
    const text = row.content.toLowerCase();
    const stamp = new Date(row.created_at);
    const start = local(stamp);
    if (/ฝึกภาษา|เรียนภาษา|language practice|practicing (?:thai|english|japanese)/.test(text)
      && !/หยุด|เลิก|stopped|quit/.test(text) && start <= today && today-start < 7*day)
      practice.set(start,row.id);
    const event = /สัมภาษณ์งาน|job interview/.test(text) ? "interview"
      : /สอบปลายภาค|สอบเข้า|มีสอบ|\bexam\b/.test(text) ? "exam"
      : /พรีเซนต์|นำเสนองาน|\bpresentation\b/.test(text) ? "presentation" : "";
    if (!event || seen.has(event)) continue;
    seen.add(event);
    if (/ยกเลิก|เลื่อน|ผ่านแล้ว|เสร็จ|ไม่มี|cancel|postpon|finished|\?/.test(text)) continue;
    const weekdayIndex = weekday.findIndex((name, i) => text.includes("วัน"+name) || text.includes(english[i]));
    let due = NaN;
    if (/พรุ่งนี้|tomorrow/.test(text)) due = start + day;
    else if (/วันนี้|today/.test(text)) due = start;
    else if (weekdayIndex >= 0) due = start + ((weekdayIndex-new Date(start).getUTCDay()+7)%7)*day;
    if ((today === due || today === due + day) && now.getTime()-stamp.getTime() >= 3600000)
      return { id: row.id, event, after: today > due };
  }
  if (practice.size >= 3 && !practice.has(today) && practice.has(today-day))
    return {id:practice.get(today-day)!,event:"practice",after:false};
  return null;
}

export function memoryCommand(text: string) {
  const match = text.match(/^(?:(?:vivian|วิเวียน)[, ]*)?(?:ลืม(?:ทุกอย่างเกี่ยวกับ|เรื่อง)|forget (?:everything about )?)(.+?)(?:ได้ไหม|หน่อย|ให้หน่อย)?[?!.]*$/i);
  const find = match?.[1].trim();
  return find && find.length >= 2 && find.length <= 160 ? find : null;
}
