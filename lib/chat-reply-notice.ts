export interface ChatReplyPayload {
  text?: string;
  code?: string;
  canRetry?: boolean;
  retryAfterSeconds?: number;
  historySaved?: boolean;
}

export interface ChatReplyNotice {
  action: "retry" | "check" | null;
  text: string;
  retryAt?: number;
  readyText?: string;
}

// A missing or interrupted reply is not proof that generation failed or quota was refunded.
export function chatReplyUnconfirmed(thai: boolean): ChatReplyNotice {
  return { action: "check", text: thai
    ? "ยังไม่รู้ว่า Vivian ตอบแล้วหรือยัง เช็กคำตอบเดิมได้โดยไม่ต้องส่งซ้ำนะ"
    : "The reply may already be saved. Check for it without sending your message again." };
}

export function chatReplyFailure(
  data: ChatReplyPayload | undefined,
  status: number,
  retryAfter: string | null,
  thai: boolean,
  now: number,
): ChatReplyNotice {
  const code = data?.code;
  if (code === "QUOTA_EXCEEDED") return { action: null, text: thai
    ? "โควตาแชตวันนี้หมดแล้ว รอหลังเที่ยงคืนเวลาไทย หรือดูแพ็กเกจใน More"
    : "Today's chat limit is reached. Try after midnight Bangkok time or see your plan in More." };
  if (code === "CHAT_NOT_CONFIGURED" || code === "TIER_UNAVAILABLE") return { action: null, text: thai
    ? "ระบบแชตยังไม่พร้อม ข้อความยังอยู่ในแชตนะ"
    : "Chat is unavailable right now. Your message is still in the chat." };

  const localLimit = status === 429 && code === "RATE_LIMITED";
  if (!localLimit && code !== "CHAT_TIMEOUT" && code !== "CHAT_UNAVAILABLE" && code !== "CHAT_UPSTREAM_BUSY") {
    return chatReplyUnconfirmed(thai);
  }
  if (!localLimit && data?.canRetry !== true) return { action: null, text: thai
    ? "Vivian ยังตอบไม่ได้ และยังยืนยันสถานะโควตาไม่ได้ ข้อความเดิมยังอยู่ในแชตนะ"
    : "Vivian couldn't reply, and the quota status is unconfirmed. Your message is still in the chat." };

  const readyText = code === "CHAT_TIMEOUT"
    ? (thai ? "Vivian ตอบไม่ทัน ลองตอบข้อความเดิมใหม่ได้เลย" : "Vivian took too long. You can retry the same message.")
    : (thai ? "Vivian ยังตอบไม่ได้ ลองตอบข้อความเดิมใหม่ได้เลย" : "Vivian couldn't reply. You can retry the same message.");
  const seconds = localLimit ? (/^\d{1,2}$/.test(retryAfter ?? "") ? Number(retryAfter) : 60) : data?.retryAfterSeconds;
  if (typeof seconds === "number" && Number.isInteger(seconds) && seconds > 0 && seconds <= 60) {
    const label = localLimit
      ? (thai ? `ส่งข้อความถี่เกินไป ลองใหม่ในอีก ${seconds} วินาที` : `Too many messages. Try again in ${seconds} seconds.`)
      : (thai ? `ระบบตอบกลับของ Vivian ติดขีดจำกัดชั่วคราว ลองใหม่ในอีก ${seconds} วินาทีนะ` : `Vivian is temporarily rate-limited. Try again in ${seconds} seconds.`);
    return { action: "retry", text: label, readyText, retryAt: now + seconds * 1000 };
  }
  return { action: "retry", text: readyText };
}
