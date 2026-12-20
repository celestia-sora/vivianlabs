import { CHAT_MESSAGES } from "./i18n/chat.ts";
import { translateMessage, type AppLocale } from "./i18n/locale.ts";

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
export function chatReplyUnconfirmed(locale: AppLocale): ChatReplyNotice {
  return { action: "check", text: translateMessage(locale, CHAT_MESSAGES,
    "ยังไม่รู้ว่า Vivian ตอบแล้วหรือยัง เช็กคำตอบเดิมได้โดยไม่ต้องส่งซ้ำนะ") };
}

export function chatReplyFailure(
  data: ChatReplyPayload | undefined,
  status: number,
  retryAfter: string | null,
  locale: AppLocale,
  now: number,
): ChatReplyNotice {
  const code = data?.code;
  const t = (source: string, variables?: { seconds: number }) => translateMessage(locale, CHAT_MESSAGES, source, variables);
  if (code === "QUOTA_EXCEEDED") return { action: null,
    text: t("โควตาแชตวันนี้หมดแล้ว รอหลังเที่ยงคืนเวลาไทย หรือดูแพ็กเกจใน More") };
  if (code === "CHAT_NOT_CONFIGURED" || code === "TIER_UNAVAILABLE") return { action: null,
    text: t("ระบบแชตยังไม่พร้อม ข้อความยังอยู่ในแชตนะ") };

  const localLimit = status === 429 && code === "RATE_LIMITED";
  if (!localLimit && code !== "CHAT_TIMEOUT" && code !== "CHAT_UNAVAILABLE" && code !== "CHAT_UPSTREAM_BUSY") {
    return chatReplyUnconfirmed(locale);
  }
  if (!localLimit && data?.canRetry !== true) return { action: null,
    text: t("Vivian ยังตอบไม่ได้ และยังยืนยันสถานะโควตาไม่ได้ ข้อความเดิมยังอยู่ในแชตนะ") };

  const readyText = t(code === "CHAT_TIMEOUT"
    ? "Vivian ตอบไม่ทัน ลองตอบข้อความเดิมใหม่ได้เลย"
    : "Vivian ยังตอบไม่ได้ ลองตอบข้อความเดิมใหม่ได้เลย");
  const seconds = localLimit ? (/^\d{1,2}$/.test(retryAfter ?? "") ? Number(retryAfter) : 60) : data?.retryAfterSeconds;
  if (typeof seconds === "number" && Number.isInteger(seconds) && seconds > 0 && seconds <= 60) {
    const label = t(localLimit
      ? "ส่งข้อความถี่เกินไป ลองใหม่ในอีก {seconds} วินาที"
      : "ระบบตอบกลับของ Vivian ติดขีดจำกัดชั่วคราว ลองใหม่ในอีก {seconds} วินาทีนะ", { seconds });
    return { action: "retry", text: label, readyText, retryAt: now + seconds * 1000 };
  }
  return { action: "retry", text: readyText };
}
