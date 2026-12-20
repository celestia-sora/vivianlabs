import assert from "node:assert/strict";
import { test } from "node:test";
import sharp from "sharp";
import { loadSceneModule } from "./scene-module-loader.mjs";

const { ChatBodyTooLargeError, MAX_CHAT_BODY_BYTES, MAX_CHAT_IMAGE_BYTES, readBoundedChatJson, validateChatImage } =
  loadSceneModule("../lib/chat-image.ts", { sharp }, { TextDecoder });

const image = (width = 4, height = 3) => sharp({ create: { width, height, channels: 3, background: "#fee" } });
const url = (type, bytes) => `data:${type};base64,${bytes.toString("base64")}`;

test("checks canonical JPEG like Companion camera, PNG, and WebP without changing the bytes", async () => {
  const inputs = [
    ["image/jpeg", await image(800, 450).jpeg({ quality: 75 }).toBuffer()],
    ["image/png", await image().png().toBuffer()],
    ["image/webp", await image().webp().toBuffer()],
  ];
  for (const [type, bytes] of inputs) {
    const dataUrl = url(type, bytes);
    const result = await validateChatImage(dataUrl);
    assert.equal(result?.mimeType, type);
    assert.equal(result?.base64, bytes.toString("base64"));
    assert.equal(result?.dataUrl, dataUrl);
  }
});

test("rejects network URLs, arbitrary files, claimed SVG and mismatched raster types", async () => {
  const png = await image().png().toBuffer();
  for (const value of [null, {}, "https://cdn.example.test/photo.jpg", png.toString("base64"),
    url("image/svg+xml", Buffer.from("<svg/>")), url("audio/wav", Buffer.from("RIFF")),
    url("image/jpeg", png), url("image/png", Buffer.from("<svg/>")),
    `${url("image/png", png)}\n`, `data:image/png;base64,${png.toString("base64").slice(0,-1)}!`]) {
    assert.equal(await validateChatImage(value), null);
  }
});

test("rejects oversized encoded data, a single long dimension, and corrupt compressed data", async () => {
  const wide = await image(4097, 2).png().toBuffer();
  const jpeg = await image(80, 50).jpeg().toBuffer();
  const startOfScan = jpeg.indexOf(Buffer.from([0xff, 0xda]));
  const rasterStart = startOfScan + 2 + jpeg.readUInt16BE(startOfScan + 2);
  const truncatedJpeg = Buffer.concat([jpeg.subarray(0, rasterStart + 1), jpeg.subarray(-2)]);
  assert.equal(await validateChatImage(url("image/jpeg", Buffer.alloc(MAX_CHAT_IMAGE_BYTES + 1))), null);
  assert.equal(await validateChatImage(url("image/png", wide)), null);
  assert.equal(await validateChatImage(url("image/jpeg", truncatedJpeg)), null);
});

test("rejects animated PNG instead of silently passing it to providers", async () => {
  const png = await image().png().toBuffer();
  const animationControlChunk = Buffer.from([0,0,0,8,97,99,84,76,0,0,0,2,0,0,0,0,0,0,0,0]);
  const animated = Buffer.concat([png.subarray(0, 33), animationControlChunk, png.subarray(33)]);
  assert.equal(await validateChatImage(url("image/png", animated)), null);
});

test("reads normal JSON with a phone-sized photo; malformed JSON is not a size error", async () => {
  const data = { messages: [{ role: "user", content: "ดูรูปหน่อย" }], image: url("image/jpeg", await image(800, 600).jpeg().toBuffer()) };
  const req = new Request("http://test.invalid/api/chat", { method: "POST", body: JSON.stringify(data) });
  const result = await readBoundedChatJson(req);
  assert.equal(result.image, data.image);
  assert.equal(result.messages[0].content, data.messages[0].content);
  const malformed = new Request("http://test.invalid/api/chat", { method: "POST", body: "{broken" });
  await assert.rejects(readBoundedChatJson(malformed), error => error.name === "SyntaxError");
});

test("cancels oversized streams, even with a falsely small declared length, and rejects excessive declared size", async () => {
  let cancelled = false;
  const body = new ReadableStream({
    start(controller) {
      const chunk = new Uint8Array(256 * 1024);
      for (let sent = 0; sent <= MAX_CHAT_BODY_BYTES; sent += chunk.length) controller.enqueue(chunk);
    },
    cancel() { cancelled = true; },
  });
  const streamed = new Request("http://test.invalid/api/chat", { method: "POST", duplex: "half", headers: { "content-length": "3" }, body });
  await assert.rejects(readBoundedChatJson(streamed), ChatBodyTooLargeError);
  assert.equal(cancelled, true);
  const declared = new Request("http://test.invalid/api/chat", { method: "POST", headers: { "content-length": String(MAX_CHAT_BODY_BYTES + 1) }, body: "{}" });
  await assert.rejects(readBoundedChatJson(declared), ChatBodyTooLargeError);
});
