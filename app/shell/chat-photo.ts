import { getAuthToken } from "@/lib/auth/fetch";

const PHOTO_TYPES = ["image/jpeg", "image/png", "image/webp", "image/heic", "image/heif"];
const PHOTO_EXTENSIONS = [".jpg", ".jpeg", ".png", ".webp", ".heic", ".heif"];
export const CHAT_PHOTO_ACCEPT = [...PHOTO_TYPES, ...PHOTO_EXTENSIONS].join(",");

export function pastedChatPhoto(clipboard: DataTransfer): File | undefined {
  const acceptable = (file: File | null) => {
    if (!file?.size) return false;
    const mime = file.type.toLowerCase();
    return PHOTO_TYPES.includes(mime) ||
      ((!mime || mime === "application/octet-stream") && PHOTO_EXTENSIONS.some((ext) => file.name.toLowerCase().endsWith(ext)));
  };
  for (const item of Array.from(clipboard.items ?? [])) {
    if (item.kind !== "file") continue;
    const file = item.getAsFile();
    if (file && acceptable(file)) return file;
  }
  // Some WebKit paste paths expose the image as a File rather than an item.
  return Array.from(clipboard.files ?? []).find(acceptable);
}

export type ChatPhoto = { src: string; width: number; height: number };
export type ChatDraft = { text: string; photo: ChatPhoto | null };
export const EMPTY_CHAT_DRAFT: ChatDraft = { text: "", photo: null };
type SentPhoto = { photo: ChatPhoto; hasCaption: boolean };
type PhotoFileType = "image/jpeg" | "image/png" | "image/webp" | "image/heic";
type PhotoError = "type" | "size" | "decode" | "heic" | "encode";

export class ChatPhotoError extends Error {
  constructor(public readonly code: PhotoError) {
    super(code);
  }
}

const MAX_SOURCE_BYTES = 25 * 1024 * 1024;
const MAX_SOURCE_PIXELS = 52_000_000;
const MAX_TRANSPORT_BYTES = 1.5 * 1024 * 1024;
const MAX_EDGE = 1600;
const HEIC_BRANDS = ["heic", "heix", "heim", "heis", "hevc", "hevx", "mif1"];

function inspectHeader(buffer: ArrayBuffer): { mime: PhotoFileType; width: number; height: number } | null {
  const bytes = new Uint8Array(buffer);
  const view = new DataView(buffer);
  if (bytes.length < 32) return null;
  const four = (index: number) => String.fromCharCode(...bytes.subarray(index, index + 4));
  if (view.getUint32(0) === 0x89504e47 && view.getUint32(4) === 0x0d0a1a0a && four(12) === "IHDR") {
    return { mime: "image/png", width: view.getUint32(16), height: view.getUint32(20) };
  }
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    // Read the frame dimensions before invoking the browser's image decoder.
    for (let i = 2; i + 8 < bytes.length;) {
      if (bytes[i++] !== 0xff) break;
      while (bytes[i] === 0xff) i++;
      if (i + 7 >= bytes.length) break;
      const marker = bytes[i++];
      if (marker === 0xda || marker === 0xd9) break;
      const length = view.getUint16(i);
      if (length < 2 || i + length > bytes.length) break;
      if (length >= 8 && marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
        return { mime: "image/jpeg", width: view.getUint16(i + 5), height: view.getUint16(i + 3) };
      }
      i += length;
    }
    return null;
  }
  if (four(0) === "RIFF" && four(8) === "WEBP") {
    const chunk = four(12);
    if (chunk === "VP8 " && view.getUint16(23) === 0x9d01 && bytes[25] === 0x2a) {
      return { mime: "image/webp", width: view.getUint16(26, true) & 0x3fff, height: view.getUint16(28, true) & 0x3fff };
    }
    if (chunk === "VP8L" && bytes[20] === 0x2f) {
      return { mime: "image/webp", width: (view.getUint16(21, true) & 0x3fff) + 1, height: ((view.getUint32(21, true) >>> 14) & 0x3fff) + 1 };
    }
    if (chunk === "VP8X") {
      const u24 = (i: number) => bytes[i] | (bytes[i + 1] << 8) | (bytes[i + 2] << 16);
      return { mime: "image/webp", width: u24(24) + 1, height: u24(27) + 1 };
    }
  }
  // Apple's HEIC is handled only by the browser's native decoder. Search the
  // bounded header for an image spatial extent before letting it decode.
  if (four(4) === "ftyp") {
    const boxEnd = Math.min(view.getUint32(0), bytes.length, 256);
    let isPhoto = HEIC_BRANDS.includes(four(8));
    for (let i = 16; i + 4 <= boxEnd && !isPhoto; i += 4) isPhoto = HEIC_BRANDS.includes(four(i));
    if (isPhoto) {
      for (let i = boxEnd + 4; i + 16 <= bytes.length; i++) {
        if (bytes[i] === 0x69 && four(i) === "ispe" && view.getUint32(i - 4) === 20) {
          return { mime: "image/heic", width: view.getUint32(i + 8), height: view.getUint32(i + 12) };
        }
      }
      throw new ChatPhotoError("heic");
    }
  }
  return null;
}

function imageBlob(canvas: HTMLCanvasElement, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
}
function asDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new ChatPhotoError("encode"));
    reader.onload = () => typeof reader.result === "string" ? resolve(reader.result) : reject(new ChatPhotoError("encode"));
    reader.readAsDataURL(blob);
  });
}

export async function prepareChatPhoto(file: File): Promise<ChatPhoto> {
  if (file.size > MAX_SOURCE_BYTES) throw new ChatPhotoError("size");
  const header = inspectHeader(await file.slice(0, 2 * 1024 * 1024).arrayBuffer());
  if (!header) throw new ChatPhotoError("type");
  if (!header.width || !header.height || header.width * header.height > MAX_SOURCE_PIXELS) throw new ChatPhotoError("size");
  const image = new Image();
  const objectUrl = URL.createObjectURL(file.slice(0, file.size, header.mime));
  const canvas = document.createElement("canvas");
  try {
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve();
      image.onerror = () => reject(new ChatPhotoError(header.mime === "image/heic" ? "heic" : "decode"));
      image.src = objectUrl;
    });
    if (!image.naturalWidth || !image.naturalHeight || image.naturalWidth * image.naturalHeight > MAX_SOURCE_PIXELS) throw new ChatPhotoError("size");
    const scale = Math.min(1, MAX_EDGE / Math.max(image.naturalWidth, image.naturalHeight));
    const width = canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    const height = canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    const context = canvas.getContext("2d", { alpha: false });
    if (!context) throw new ChatPhotoError("encode");
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, width, height);
    context.drawImage(image, 0, 0, width, height);
    for (const quality of [0.88, 0.74, 0.6]) {
      const blob = await imageBlob(canvas, quality);
      if (blob?.type === "image/jpeg" && blob.size > 0 && blob.size <= MAX_TRANSPORT_BYTES) {
        return { src: await asDataUrl(blob), width, height };
      }
    }
    throw new ChatPhotoError("encode");
  } finally {
    URL.revokeObjectURL(objectUrl);
    image.removeAttribute("src");
    canvas.width = canvas.height = 0;
  }
}

export function chatPhotoErrorText(error: unknown, thai: boolean): string {
  switch (error instanceof ChatPhotoError ? error.code : "decode") {
    case "type": return thai ? "เลือกรูป JPG, PNG หรือ WebP นะ" : "Choose a JPG, PNG, or WebP photo.";
    case "size": return thai ? "รูปนี้ใหญ่เกินไป ลองเลือกรูปขนาดเล็กกว่า (ไฟล์ไม่เกิน 25 MB)" : "This photo is too large. Try a smaller photo (up to 25 MB).";
    case "heic": return thai ? "เบราว์เซอร์นี้เปิดรูป HEIC ไม่ได้ ลองเลือกรูป JPG, PNG หรือ WebP แทนนะ" : "Your browser couldn't open this HEIC photo. Try JPG, PNG, or WebP.";
    default: return thai ? "เตรียมรูปนี้ไม่ได้ ลองเลือกรูปอื่นนะ" : "Couldn't prepare this photo. Try another one.";
  }
}

function retain<K, V>(items: Map<K, V>, key: K, value: V | undefined, limit: number) {
  items.delete(key);
  if (value !== undefined) items.set(key, value);
  if (items.size > limit) {
    const oldest = items.keys().next();
    if (!oldest.done) items.delete(oldest.value);
  }
}

class ChatPhotoMemory {
  private drafts = new Map<string, ChatDraft>();
  private sent = new Map<string, SentPhoto>();

  draft(id: string) { return this.drafts.get(id) ?? EMPTY_CHAT_DRAFT; }

  rememberDraft(id: string, draft: ChatDraft) {
    if (id) retain(this.drafts, id, draft.photo || draft.text ? draft : undefined, 8);
  }

  photo(thread: string, message: string | undefined) {
    return message ? this.sent.get(thread + ":" + message) : undefined;
  }

  rememberPhoto(thread: string, message: string, photo: SentPhoto) {
    retain(this.sent, thread + ":" + message, photo, 10);
  }

  clear() {
    this.drafts.clear();
    this.sent.clear();
  }
}

// Bytes never enter the HistoryMessage shape, localStorage, IndexedDB or cloud
// history. The document's state survives client-side tabs, not reloads.
let owner: string | null = null;
let currentMemory = new ChatPhotoMemory();

export function getChatPhotoMemory() {
  const token = getAuthToken();
  if (token !== owner) {
    currentMemory.clear();
    currentMemory = new ChatPhotoMemory();
    owner = token;
  }
  return currentMemory;
}
