import "server-only";
import sharp from "sharp";

export const MAX_CHAT_BODY_BYTES = Math.floor(3.6 * 1024 * 1024);
export const MAX_CHAT_IMAGE_BYTES = 2.25 * 1024 * 1024;
const MAX_CHAT_IMAGE_EDGE = 4096;
const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const FORMATS = { "image/jpeg": "jpeg", "image/png": "png", "image/webp": "webp" } as const;
type ChatImageMime = keyof typeof FORMATS;
export type ChatImage = Readonly<{ mimeType: ChatImageMime; base64: string; dataUrl: string }>;

export class ChatBodyTooLargeError extends Error {}

export async function readBoundedChatJson(request: Request): Promise<unknown> {
  if (Number(request.headers.get("content-length")) > MAX_CHAT_BODY_BYTES) {
    void request.body?.cancel().catch(() => {});
    throw new ChatBodyTooLargeError();
  }
  const reader = request.body?.getReader();
  if (!reader) throw new SyntaxError("Missing chat JSON body");
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_CHAT_BODY_BYTES) {
        void reader.cancel().catch(() => {});
        throw new ChatBodyTooLargeError();
      }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks, size)));
}

function isStillPng(bytes: Buffer) {
  if (!bytes.subarray(0, 8).equals(PNG_SIGNATURE)) return false;
  for (let offset = 8; offset + 12 <= bytes.length;) {
    const end = offset + 12 + bytes.readUInt32BE(offset);
    if (end > bytes.length) return false;
    const kind = bytes.toString("ascii", offset + 4, offset + 8);
    if (kind === "acTL" || kind === "fcTL" || kind === "fdAT") return false;
    if (kind === "IEND") return end === bytes.length;
    offset = end;
  }
  return false;
}

function matchesImageSignature(bytes: Buffer, mimeType: ChatImageMime) {
  if (mimeType === "image/jpeg") {
    return bytes.length > 4 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff &&
      bytes[bytes.length - 2] === 0xff && bytes[bytes.length - 1] === 0xd9;
  }
  if (mimeType === "image/png") return isStillPng(bytes);
  return bytes.length >= 20 && bytes.toString("ascii", 0, 4) === "RIFF" &&
    bytes.toString("ascii", 8, 12) === "WEBP" && bytes.readUInt32LE(4) + 8 === bytes.length;
}

export async function validateChatImage(value: unknown): Promise<ChatImage | null> {
  const maxEncoded = 4 * Math.ceil(MAX_CHAT_IMAGE_BYTES / 3);
  if (typeof value !== "string" || value.length > maxEncoded + "data:image/jpeg;base64,".length) return null;
  const prefix = /^data:(image\/(?:jpeg|png|webp));base64,/.exec(value);
  if (!prefix) return null;
  const mimeType = prefix[1] as ChatImageMime;
  const base64 = value.slice(prefix[0].length);
  if (!base64.length || base64.length % 4 || base64.length > maxEncoded ||
      !/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) return null;

  const bytes = Buffer.from(base64, "base64");
  // Buffer's base64 decoder is permissive. Check the canonical encoding so
  // providers only see the exact checked bytes, never an alternative encoding.
  if (bytes.length > MAX_CHAT_IMAGE_BYTES || bytes.toString("base64") !== base64 || !matchesImageSignature(bytes, mimeType)) return null;
  try {
    const input = sharp(bytes, { limitInputPixels: MAX_CHAT_IMAGE_EDGE * MAX_CHAT_IMAGE_EDGE, failOn: "warning" });
    const { format, width, height, pages } = await input.metadata();
    if (format !== FORMATS[mimeType] || !width || !height ||
        width > MAX_CHAT_IMAGE_EDGE || height > MAX_CHAT_IMAGE_EDGE || (pages ?? 1) > 1) return null;
    // Validate the compressed raster too; metadata alone accepts damaged files.
    await input.timeout({ seconds: 2 }).stats();
    return { mimeType, base64, dataUrl: value };
  } catch {
    // Do not log bytes, claims or native decoder errors from an upload.
    return null;
  }
}
