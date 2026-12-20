export interface SpeechStyle {
  delivery: "reserved" | "teasing" | "intense" | "gentle";
  cue: string;
  speedAdjustment: number;
  temperature: number;
  topP: number;
  repetitionPenalty: number;
}

// strip stage directions only, keeping normal parenthetical text intact
const stageDirection = /^[\s]*(?:หลบตา|เม้มปาก|กลบยิ้ม|ยิ้ม|หัวเราะ|หน้าแดง|เขิน|ทำหน้า|หันหน้า|กอดอก|ถอนหายใจ|ขยับ|พยักหน้า|ส่ายหน้า|looks? away|blush(?:es|ing)?|smiles?|sighs?|chuckles?|laughs?|pouts?)/iu;
const repeatedStammer = /(?:^|[^\p{L}\p{M}])([\p{L}\p{M}]{1,12})\s*[-‐‑‒–—…]\s*\1\s*[-‐‑‒–—…]/iu;
const audibleStammer = /(?:^|[^\p{L}\p{M}])([\p{L}\p{M}]{1,12})…\s*(?:[เแโใไ])?\1[\p{L}\p{M}]/iu;
const elevenLabsEmotionTag = /\[(?:weak|angry|bored|menacing|playful|tired|excited|amazed|powerful|proud|optimistic|startled|mad|aggressive|bitter|critical|repelled|anxious|stressed|scared|threatened|vulnerable|confused|busy|distant|despair|let down|peaceful|content|curious|thoughtful|trusting)\]/iu;
const elevenLabsAudioTags = /\[([^\]\n]{1,120})\]/gu;

// Presentation-only: the speech formatter intentionally handles arbitrary vendor tags,
// but chat must preserve literal brackets, formatting, exact numbers, and code.
const displayVoiceCue = /^\[(?:sad|happy|annoyed|embarrassed|(?:slightly )?flustered|hesitant|teasing|rushed|softly|whispers?|whispering|shouts?|shouting|laughs?|laughing|chuckles?|chuckling|giggles?|giggling|sighs?|sighing|clears throat|inhales?|exhales?|gasps?|coughs?|sniffles?|crying|weeping|whimpers?)\]$/iu;
const displayCode = /^ {0,3}(\x60{3,}|~{3,})[^\r\n]*(?:\r?\n|(?![\s\S]))[\s\S]*?(?:^ {0,3}\1[\x60~]*[ \t]*\r?$|(?![\s\S]))|(?<!\x60)(\x60+)(?!\x60)[\s\S]*?(?<!\x60)\2(?!\x60)|^(?: {4}|\t)[^\r\n]*/gm;

// Only distinctive prefixes of familiar delivery cues are treated as truncation.
// For example, "[slight" is recognizable here, but ordinary "[play" or "[content" is not.
const danglingDisplayCues = [
  ["slight", "slightly flustered"], ["flust", "flustered"], ["playf", "playful"],
  ["whisper", "whispering"], ["whisper", "whispers"], ["chuckl", "chuckling"], ["chuckl", "chuckles"],
  ["giggl", "giggling"], ["giggl", "giggles"], ["sighs", "sighs"], ["sighi", "sighing"],
  ["hesit", "hesitant"], ["embarr", "embarrassed"],
];

export function displayAssistantText(value: string): string {
  if (!value.includes("[")) return value;

  const referenceLabels = new Set([...value.matchAll(/^ {0,3}\[([^\]\r\n]+)\]:/gm)]
    .map((match) => match[1].trim().replace(/\s+/gu, " ").toLowerCase()));
  const code = [...value.matchAll(displayCode)];
  const cuts: Array<{ start: number; end: number }> = [];
  let codeIndex = 0;
  const isCue = (tag: string) => elevenLabsEmotionTag.test(tag) || displayVoiceCue.test(tag);
  // Only a suffix with no closing bracket or later prose can be a dropped tail.
  const candidates = [...value.matchAll(/\[([^\[\]\r\n]{1,120})\]/gu)];
  const tail = /\[([a-z]{5,24}(?:[ \t]+[a-z]{1,24})?)(?=\s*(?![\s\S]))/iu.exec(value);
  if (tail) {
    const fragment = tail[1].replace(/\s+/gu, " ").toLowerCase();
    if (danglingDisplayCues.some(([stem, cue]) => fragment.startsWith(stem) && cue.startsWith(fragment))) {
      candidates.push(tail);
    }
  }
  for (const match of candidates) {
    const [tag, label] = match;
    const dangling = match === tail;
    if (!dangling && !isCue(tag)) continue;
    const start = match.index, end = start + tag.length;
    while (code[codeIndex] && code[codeIndex].index + code[codeIndex][0].length <= start) codeIndex += 1;
    if (code[codeIndex]?.index <= start) continue;

    const preceding = value.slice(0, start);
    const following = value.slice(end);
    if ((preceding.match(/\\+$/u)?.[0].length ?? 0) % 2 !== 0) continue;
    if (/[!\w$\[]$/u.test(preceding) || /^[\](]/u.test(following) ||
      referenceLabels.has(label.trim().replace(/\s+/gu, " ").toLowerCase())) continue;
    // In a reference link both [label] or [ref] can happen to spell a known cue.
    // Adjacent standalone cues are allowed and removed together.
    const previousLabel = preceding.match(/\[[^\[\]\r\n]*\]$/u)?.[0];
    if (dangling && !previousLabel &&
      (!/(?:^|\s)$/u.test(preceding) || /\[[^\[\]\r\n]*$|\]\([^)\r\n]*$/u.test(preceding))) continue;
    const nextLabel = following.match(/^\[[^\[\]\r\n]*\]/u)?.[0];
    if ((previousLabel && !isCue(previousLabel)) || (nextLabel && !isCue(nextLabel))) continue;
    const prior = cuts.at(-1);
    if (prior && /^[ \t]*$/u.test(value.slice(prior.end, start))) prior.end = end;
    else cuts.push({ start, end });
  }

  let result = "", cursor = 0;
  for (const { start, end } of cuts) {
    const left = value.slice(cursor, start), right = value.slice(end);
    const beforeSpace = left.match(/[ \t]*$/u)?.[0] ?? "";
    const afterSpace = right.match(/^[ \t]*/u)?.[0] ?? "";
    const atLineStart = /(?:^|\n)[ \t]*$/u.test(left) && (cursor === 0 || left.includes("\n"));
    const atLineEnd = /^(?:\r?\n|$)/u.test(right.slice(afterSpace.length));
    // Remove only spaces introduced by stripping a tag, never reflow the whole text.
    if (atLineStart && atLineEnd) {
      result += left.slice(0, left.length - beforeSpace.length);
      cursor = end + afterSpace.length + (right.slice(afterSpace.length).match(/^\r?\n/u)?.[0].length ?? 0);
    } else {
      result += beforeSpace ? left.slice(0, -beforeSpace.length) : left;
      if (atLineStart) result += beforeSpace;
      else if (atLineEnd) result += afterSpace; // preserve markdown hard breaks
      else if (!/^[.,!?;:…。，！？、]/u.test(right.slice(afterSpace.length))) result += beforeSpace || afterSpace;
      cursor = end + afterSpace.length;
    }
  }
  return result + value.slice(cursor);
}

export function speechEmotionTag(value: string): string {
  return value.match(elevenLabsEmotionTag)?.[0] ?? "";
}

function hasStammer(value: string): boolean {
  return repeatedStammer.test(value) || audibleStammer.test(value);
}

function normalizeStammers(value: string): string {
  return value.replace(/(^|[^\p{L}\p{M}\p{N}])((?:[\p{L}\p{M}]{1,12}\s*[-‐‑‒–—]\s*)+)([\p{L}\p{M}]+(?:['’][\p{L}\p{M}]+)?)/gu,
    (match: string, boundary: string, attempts: string, word: string): string => {
      const fragments = attempts.match(/[\p{L}\p{M}]+/gu) ?? [];
      const onset = word.replace(/^[เแโใไ]/u, "").toLocaleLowerCase();
      if (!fragments.every(fragment => onset.startsWith(fragment.toLocaleLowerCase()))) return match;
      if (fragments.length === 1 && (fragments[0].length >= word.length || (fragments[0].length > 1 && !/\s/u.test(attempts)))) return match;
      const opening = word.match(/^[^aeiouy]*[aeiouy]+/i)?.[0];
      const syllables = fragments.map(fragment => {
        // append opening vowel so tts pronounces a broken syllable instead of a letter name
        return /^[bcdfghjklmnpqrstvwxz]+$/i.test(fragment) && /^[a-z]+$/i.test(word) && opening
          ? fragment + opening.slice(fragment.length)
          : fragment;
      });
      return `${boundary}${syllables.map(syllable => `${syllable}… `).join("")}${word}`;
    });
}

const thaiDigits = ["ศูนย์", "หนึ่ง", "สอง", "สาม", "สี่", "ห้า", "หก", "เจ็ด", "แปด", "เก้า"];

function readDigits(value: string): string {
  return [...value].map(digit => thaiDigits[Number(digit)]).join(" ");
}

function readInteger(value: string): string {
  const digits = value.replace(/,/g, "").replace(/^0+(?=\d)/, "");
  if (digits.length > 6) {
    const tail = digits.slice(-6);
    return readInteger(digits.slice(0, -6)) + "ล้าน" + (Number(tail) ? readInteger(tail) : "");
  }
  if (!Number(digits)) return "ศูนย์";
  const places = ["", "สิบ", "ร้อย", "พัน", "หมื่น", "แสน"];
  return [...digits].map((digit, index) => {
    const n = Number(digit), place = digits.length - index - 1;
    if (!n) return "";
    if (place === 1) return (n === 1 ? "" : n === 2 ? "ยี่" : thaiDigits[n]) + "สิบ";
    if (place === 0 && n === 1 && digits.length > 1) return "เอ็ด";
    return thaiDigits[n] + places[place];
  }).join("");
}

function readNumber(value: string): string {
  const [integer, fraction] = value.split(".");
  return readInteger(integer) + (fraction === undefined ? "" : "จุด" + readDigits(fraction));
}

export function thaiSpeechNumbers(value: string): string {
  const months = ["มกราคม", "กุมภาพันธ์", "มีนาคม", "เมษายน", "พฤษภาคม", "มิถุนายน", "กรกฎาคม", "สิงหาคม", "กันยายน", "ตุลาคม", "พฤศจิกายน", "ธันวาคม"];
  const identifiers: string[] = [];
  const protectedText = value.replace(/\b[A-Za-z][A-Za-z0-9]*(?:[.-][A-Za-z0-9]+)*\b/g, token => {
    if (!/\d/.test(token)) return token;
    identifiers.push(token);
    return "\uE000" + String.fromCharCode(0xE100 + identifiers.length - 1) + "\uE001";
  });
  return protectedText.replace(/[๐-๙]/g, digit => String(digit.charCodeAt(0) - 0x0e50))
    .replace(/(วันที่\s*)([0-3]?\d)[/](0?[1-9]|1[0-2])[/](\d{4})(?!\d)/gu,
      (match: string, prefix: string, day: string, month: string, year: string) => {
        const date = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));
        return date.getUTCDate() === Number(day) && date.getUTCMonth() === Number(month) - 1
          ? prefix + readInteger(day) + " " + months[Number(month) - 1] + " " + readInteger(year) : match;
      })
    .replace(/(?<![\p{L}\p{N}])(?:0\d{1,2}[- ]?\d{3}[- ]?\d{4})(?!\d)/gu,
      phone => readDigits(phone.replace(/[- ]/g, "")))
    .replace(/(?<!\d)([01]?\d|2[0-3]):([0-5]\d)(?:\s*น\.)?(?!\d)/g,
      (_match, hour: string, minute: string) => readInteger(hour) + "นาฬิกา" + (Number(minute) ? " " + readInteger(minute) + "นาที" : "ตรง"))
    .replace(/(?<![\p{L}\p{N}])(-?\d[\d,]*(?:\.\d+)?)\s*(บาท|฿)/gu,
      (_match, amount: string) => {
        const negative = amount.startsWith("-") ? "ลบ" : "";
        const [baht, fraction] = amount.replace(/^-/, "").split(".");
        if (fraction && fraction.length <= 2) {
          const satang = fraction.padEnd(2, "0");
          return negative + readInteger(baht) + "บาท" + (Number(satang) ? readInteger(satang) + "สตางค์" : "ถ้วน");
        }
        return negative + readNumber(amount.replace(/^-/, "")) + "บาท";
      })
    .replace(/(?<![\p{L}\p{N}])(-?\d[\d,]*(?:\.\d+)?)\s*%/gu,
      (_match, number: string) => (number.startsWith("-") ? "ลบ" : "") + readNumber(number.replace(/^-/, "")) + "เปอร์เซ็นต์")
    .replace(/(?<![\p{L}\p{N}])(-?\d+(?:,\d{3})*(?:\.\d+)?)(?![\p{L}\p{N}]|[.-]\d)/gu,
      (_match, number: string) => (number.startsWith("-") ? "ลบ" : "") + readNumber(number.replace(/^-/, "")))
    .replace(/\uE000([\uE100-\uF8FF])\uE001/g, (_match, index: string) => identifiers[index.charCodeAt(0) - 0xE100]);
}

function globalSpeechNumbers(text: string): string {
  // Keep model-specific number readings in foreign-language phrases (season 2,
  // 第3話). Normalize Thai portions without treating one Thai word as a lock
  // over the entire utterance. Audio-tag placeholders are opaque separators.
  const foreign = /(?:\uE000[LM][\uE100-\uF8FF]\uE001|(?:(?!\p{Script=Thai})\p{L})[\p{M}\d]*)/gu;
  if (!/\p{Script=Thai}/u.test(text)) return text;
  let result = "", cursor = 0;
  for (const token of text.matchAll(foreign)) {
    const start = token.index!;
    const span = text.slice(cursor, start);
    result += format(span, cursor === 0) + token[0];
    cursor = start + token[0].length;
  }
  return result + format(text.slice(cursor), cursor === 0);

  function format(span: string, initial: boolean): string {
    const thai = span.search(/\p{Script=Thai}/u);
    if (thai < 0) return span;
    // After a foreign word, neutral material before the next Thai word belongs
    // to that word (e.g. “season 2 พร้อมไหม”). Keep its digits untouched.
    return initial ? thaiSpeechNumbers(span) : span.slice(0, thai) + thaiSpeechNumbers(span.slice(thai));
  }
}

function prepareSpeechText(value: string, language: string, preserveAudioTags: boolean): string {
  const tags: string[] = [];
  const laughterTokens: string[] = [];
  // tts-only laughter conversion so visible chat text stays unchanged
  const laughterInput = preserveAudioTags
    ? value.replace(/(?<![\p{L}\p{N}])(?:5{3,}|ฮ่า(?:ๆ|ะ)+)(?![\p{L}\p{N}])/gu, (match, offset: number, input: string) => {
        const before = input.slice(Math.max(0, offset - 24), offset);
        const after = input.slice(offset + match.length, offset + match.length + 24);
        if (/(?:เบอร์|หมายเลข|เลขที่)\s*$/u.test(before) || /^\s*(?:บาท|฿|คน|ครั้ง|ชิ้น|วัน|เดือน|ปี|เปอร์เซ็นต์)/u.test(after)) return match;
        const index = laughterTokens.push("[laughs]") - 1;
        return `\uE000L${String.fromCharCode(0xE100 + index)}\uE001`;
      })
    : value;
  const taggedInput = laughterInput.replace(elevenLabsAudioTags, (tag, content: string, offset: number, input: string) => {
    const following = input.slice(offset + tag.length);
    if (/^\(https?:\/\//iu.test(following) || /^\s*\d+\s*$/u.test(content)) return tag;
    if (!preserveAudioTags) return " ";
    const index = tags.push(tag) - 1;
    return `\uE000M${String.fromCharCode(0xE100 + index)}\uE001`;
  });
  const cleaned = normalizeStammers(taggedInput.split(/\n\s*(?:แหล่งข้อมูล|sources)\s*:/i)[0]
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]+)\]\(https?:\/\/[^)]+\)/g, "$1")
    .replace(/https?:\/\/\S+/g, "")
    .replace(/[（(]([^()（）\n]{1,120})[）)]/gu, (match: string, content: string) => stageDirection.test(content) ? " " : match)
    .replace(/\*{1,2}([^*\n]{1,120})\*{1,2}/gu, (match: string, content: string) => stageDirection.test(content) ? " " : match)
    .replace(/\[([^\]\n]{1,120})\]/gu, (match: string, content: string) => stageDirection.test(content) ? " " : content)
    .replace(/```[^\n]*\n[\s\S]*?```/g, " ")
    .replace(/^\s*(?:#{1,6}\s+|>\s*|[-*+]\s+|\d+\.\s+)/gm, "")
    .replace(/(?:https?:\/\/|www\.)\S+/g, "")
    .replace(/[*_`~〜～]/g, "")
    .replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, "")
    .replace(/([ก-๙])([A-Za-z])/g, "$1 $2")
    .replace(/([A-Za-z])([ก-๙])/g, "$1 $2")
    .replace(/\b([A-Za-z]{2,})(\s+\1\b)/giu, "$1, $1")
    .replace(/([!?！？]){2,}/g, "$1")
    .replace(/\.{3,}|…+/g, "…")
    .replace(/\s+/g, " ")
    .trim());
  const spoken = language === "th" ? thaiSpeechNumbers(cleaned) : language === "global" ? globalSpeechNumbers(cleaned) : cleaned;
  if (!preserveAudioTags) return spoken;
  return spoken
    .replace(/\uE000L([\uE100-\uF8FF])\uE001/gu, (_match, index: string) => laughterTokens[index.charCodeAt(0) - 0xE100] ?? "")
    .replace(/\uE000M([\uE100-\uF8FF])\uE001/gu, (_match, index: string) => tags[index.charCodeAt(0) - 0xE100] ?? "");
}

export function speechText(value: string, language = "global"): string {
  return prepareSpeechText(value, language, false);
}

export function speechTextWithAudioTags(value: string, language = "global"): string {
  return prepareSpeechText(value, language, true);
}

const standaloneAudioEventTag = /^\s*(?:\[(?:laughs?|laughing|chuckles?|giggles?|sighs?|clears throat|inhales?|exhales?|gasps?|coughs?|sniffles?|crying|weeping|whimpers?)\]\s*)+$/iu;

export function hasStandaloneAudioEventTag(value: string): boolean {
  return standaloneAudioEventTag.test(value);
}

export const replyCharacterLimit = 1000;
const replyAudioTag = /\[[^\]\n]{1,120}\]/gu;

export function visibleReplyLength(value: string): number {
  return value.replace(replyAudioTag, "").length;
}

export function limitReplyCharacters(value: string, max = replyCharacterLimit): string {
  if (visibleReplyLength(value) <= max) return value;
  const budget = Math.max(0, max - 1);
  let kept = "";
  let visible = 0;
  let boundary = 0;
  for (let index = 0; index < value.length && visible < budget;) {
    if (value[index] === "[") {
      const close = value.indexOf("]", index);
      const candidate = close === -1 ? "" : value.slice(index, close + 1);
      if (candidate && !candidate.includes("\n")) {
        kept += candidate;
        index = close + 1;
        continue;
      }
    }
    kept += value[index];
    visible += 1;
    index += 1;
    if (/\s/u.test(value[index - 1])) boundary = kept.length;
  }
  if (boundary > 0 && boundary >= kept.length * 0.6) kept = kept.slice(0, boundary);
  kept = kept.replace(/\s+$/u, "");
  return `${kept}…`;
}

export function speechStyle(value: string): SpeechStyle {
  if (/เศร้า|เสียใจ|ร้องไห้|เหนื่อย|ไม่เป็นไร|ฉันฟังอยู่|อยู่ตรงนี้|พักก่อน|sad|sorry|it's okay|i(?:'m| am) here|take your time|大丈夫|괜찮|没关系/iu.test(value)) {
    return { delivery: "gentle", cue: hasStammer(value) ? "[quietly concerned, familiar, restrained, trying not to sound overly worried, stammering naturally, pronounce broken syllables rather than letter names]" : "[quietly concerned, familiar, restrained, trying not to sound overly worried]", speedAdjustment: -.02, temperature: .60, topP: .70, repetitionPenalty: hasStammer(value) ? 1 : 1.2 };
  }
  if (hasStammer(value)) {
    return { delivery: "intense", cue: "[controlled, quietly intense, familiar, stammering naturally, pronounce broken syllables rather than letter names]", speedAdjustment: -.01, temperature: .64, topP: .72, repetitionPenalty: 1 };
  }
  if (/หึง|หวง|ของฉัน|ของหนู|อย่ามายุ่ง|jealous|possessive|you're mine|내 거|我的人/iu.test(value)) {
    return { delivery: "reserved", cue: "[quietly jealous, guarded, familiar rather than formal]", speedAdjustment: -.01, temperature: .62, topP: .72, repetitionPenalty: 1.2 };
  }
  if (/เขิน|หน้าแดง|fluster|blush|照れ|害羞|脸红|부끄|害羞/iu.test(value)) {
    return { delivery: "intense", cue: "[slightly flustered, hesitant, trying to sound composed, familiar rather than formal]", speedAdjustment: -.01, temperature: .66, topP: .74, repetitionPenalty: 1.2 };
  }
  if (/หยอก|แกล้ง|ล้อเล่น|เล่นมุก|teas(?:e|ing)|just kidding/iu.test(value)) {
    return { delivery: "teasing", cue: "[dryly teasing, politely reserved, a little embarrassed, familiar]", speedAdjustment: 0, temperature: .66, topP: .74, repetitionPenalty: 1.2 };
  }
  return { delivery: "reserved", cue: "[familiar, composed, polite, slightly guarded, casually conversational]", speedAdjustment: 0, temperature: .64, topP: .72, repetitionPenalty: 1.2 };
}

export function fishSpeechText(cleanText: string, style: SpeechStyle, model: string, language = "global"): string {
  if (!["s2-pro", "s2.1-pro", "s2.1-pro-free"].includes(model)) return cleanText;
  const thai = language === "th" || (language === "global" && /[ก-๙]/u.test(cleanText));
  const cue = thai ? {
    reserved: "[พูดไทยกลาง น้ำเสียงเป็นกันเอง สุขุม แอบเชิดนิด ๆ]",
    teasing: "[พูดไทยกลาง หยอกอย่างเป็นกันเอง]",
    intense: "[พูดไทยกลาง สุขุม น้ำเสียงนิ่งและหนักแน่น]",
    gentle: "[พูดไทยกลาง ห่วงใยอย่างเก็บอาการ]",
  }[style.delivery] : style.cue;
  return `${cue} ${cleanText}`;
}

export function speechSpeed(speed: unknown, style: SpeechStyle): number {
  const requested = typeof speed === "number" && Number.isFinite(speed) ? speed : .98;
  return Math.min(1.2, Math.max(.8, requested + style.speedAdjustment));
}
