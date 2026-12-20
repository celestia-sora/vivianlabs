type Turn = { role: "user" | "assistant"; content: string };

// Explicitly user-directed identity/recognition, not a question about Vivian or another person.
const identityRecall = /(?:ฉัน|ผม|เรา|หนู|เค้า)\s*(?:คือ|เป็น)?\s*ใคร|(?:ฉัน|ผม|เรา|หนู|เค้า)\s*เป็นคนแบบไหน|(?:จำ|รู้จัก)\s*(?:ฉัน|ผม|เรา|หนู|เค้า|ชื่อ(?:ฉัน|ผม|เรา)?)\s*(?:ได้)?\s*(?:ไหม|มั้ย|หรือเปล่า|รึเปล่า|ป่าว|เปล่า|มะ|หรือไม่)|ชื่อ\s*(?:ฉัน|ผม|เรา|หนู|เค้า)\s*(?:คืออะไร|อะไร|ว่าอะไร)|\b(?:who (?:am i|do you think i am)|(?:do|can) you remember me|what (?:do you (?:remember|know) about me|is my name)|how would you describe me)\b/iu;
const directCorrection = /^(?:(?:เดี๋ยว|เอ่อ|เออ|เฮ้ย|อ้าว|หืม|อืม|ขอโทษ)\s*[,ๆ]?\s*){0,2}(?:ไม่ใช่|ไม่ถูก|ผิดแล้ว|นั่นไม่จริง|(?:ฉัน|ผม|เรา|หนู|เค้า)(?:ไม่ได้พูด|ไม่เคยบอก|ไม่ได้บอก)|ไม่ได้หมายความว่า|อย่าพูดแบบนั้น|หยุดพูดแบบนั้น|(?:actually[,\s]+)?(?:that's (?:not right|incorrect|not what i (?:said|meant))|you got (?:that|it) wrong|i (?:didn't say|didn't mean|never said)|no[, ]+(?:i didn't|that's not)))/iu;
const challengesIdentityGuess = /^(?:แย่จัด|แย่เลย|พูดอะไร|พูดแบบนั้น|มั่ว|เดาไปเรื่อย)|(?:ได้ที่ไหนเล่า|ที่ไหนเล่า|ไม่เคยพูดแบบนั้น|ไม่เคยบอกแบบนั้น|ไม่ได้เป็นแบบนั้น|ไปเอามาจากไหน|ทำไม(?:ถึง)?พูดแบบนั้น)/iu;

function wording(text: string): string {
  return text.normalize("NFKC").toLowerCase()
    .replace(/\[[^\]\n]{1,120}\]/gu, "")
    .replace(/[^\p{L}\p{M}\p{N}]/gu, "");
}

function trigrams(text: string): Set<string> {
  const chars = Array.from(text);
  return new Set(chars.slice(0, -2).map((_, i) => chars.slice(i, i + 3).join("")));
}

// Only used after a correction. Detect a substantial near-verbatim repeat, not a common short phrase.
export function repeatsRejectedReply(candidate: string, rejected: string): boolean {
  const a = wording(candidate);
  const b = wording(rejected);
  if (a.length < 28 || b.length < 28) return false;
  if (a.includes(b) && b.length >= a.length * 0.65) return true;
  if (b.includes(a) && a.length >= b.length * 0.65) return true;
  if (Math.min(a.length, b.length) < Math.max(a.length, b.length) * 0.78) return false;
  const aSet = trigrams(a);
  const bSet = trigrams(b);
  let common = 0;
  for (const gram of aSet) if (bSet.has(gram)) common++;
  return (2 * common) / (aSet.size + bSet.size) >= 0.88;
}

export function groundChatTurn(turns: readonly Turn[]) {
  const last = turns.at(-1);
  const isIdentityRecall = last?.role === "user" && identityRecall.test(last.content);
  const previous = turns.at(-2);
  const previousUser = turns.at(-3);
  const isIdentityFollowup = previousUser?.role === "user" && identityRecall.test(previousUser.content);
  const rejected = last?.role === "user" && previous?.role === "assistant" &&
    (directCorrection.test(last.content.trim()) || (isIdentityFollowup && challengesIdentityGuess.test(last.content.trim())))
    ? previous.content : "";
  const focus = isIdentityRecall
    ? " เมื่อผู้ใช้ถามว่าตัวเองคือใครหรือจำได้ไหม ให้บอกเฉพาะชื่อที่ผู้ใช้เลือกและรายละเอียดที่มีหลักฐานตรงคำถาม ถ้าไม่รู้ว่าเขาทำอะไรหรือเป็นอะไรให้บอกว่าไม่รู้ ไม่แซวกลบเกลื่อน"
    : "";
  const correction = rejected
    ? " ตานี้ให้รับคำแก้หรือรับว่าพูดเกินข้อมูลก่อนอย่างจริงใจ แล้วตอบจากข้อเท็จจริงที่เหลือโดยไม่ทวนหรือปกป้องคำตอบที่ถูกทัก"
    : "";
  const grounding = "\n\nความถูกต้องเกี่ยวกับผู้ใช้ (เหนือกว่าบุคลิกและสไตล์): ข้อมูลที่ผู้ใช้แก้ล่าสุดแทนความจำเก่าและคำตอบเก่า ใช้เฉพาะข้อมูลจากผู้ใช้ โปรไฟล์ หรือความจำที่ไม่ขัดกัน คำเดาของ Vivian และมุกในคำตอบก่อนหน้าไม่ใช่หลักฐาน ห้ามเดาตัวตน อาชีพ ผลงาน หรือตัดสินผู้ใช้ ถ้าข้อมูลไม่พอให้บอกตรง ๆ" + focus + correction;
  const providerTurns = isIdentityRecall || (rejected && isIdentityFollowup)
    ? turns.filter((turn) => turn.role === "user")
    : rejected
      ? turns.filter((turn, i) => i !== turns.length - 2 &&
        (turn.role !== "assistant" || !repeatsRejectedReply(turn.content, rejected)))
      : turns;
  return { grounding, providerTurns, isIdentityRecall, rejected };
}

const repair: Record<string, string> = {
  th: "ขอโทษนะ เมื่อกี้วิเวียนตอบเกินข้อมูลที่มี ขอไม่เดาแทนเธอค่ะ",
  en: "Sorry, I spoke without enough information. I shouldn't guess about you.",
  ja: "ごめんね。根拠もないのに決めつけちゃった。もう勝手に推測しないね。",
  ko: "미안해. 근거도 없이 단정했어. 네 얘기를 함부로 짐작하지 않을게.",
  zh: "对不起，刚才是我没有根据就下了结论。我不该乱猜你的事。",
};

export function correctionAcknowledgment(language: string, latestUserText: string): string {
  const resolved = language !== "global" ? language : /\p{Script=Thai}/u.test(latestUserText) ? "th"
    : /[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(latestUserText) ? "ja"
    : /\p{Script=Hangul}/u.test(latestUserText) ? "ko"
    : /\p{Script=Han}/u.test(latestUserText) ? "zh" : /\p{Script=Latin}/u.test(latestUserText) ? "en" : "th";
  return repair[resolved] ?? repair.th;
}
