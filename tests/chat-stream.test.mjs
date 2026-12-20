import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readProviderStream, timedChatResponse, readChatResponse } from '../lib/chat-stream.ts';
const encode = text => new TextEncoder().encode(text);
function sse(parts) { return new Response(new ReadableStream({ start(controller) { parts.forEach(part => controller.enqueue(encode(part))); controller.close(); } }), { headers: { 'Content-Type': 'text/event-stream' } }); }

test('fragmented SSE observes actual content once, preserves Unicode and excludes reasoning', async () => {
  let count = 0;
  const response = await readProviderStream(sse(['data: {"choices":[{"delta":{"reasoning":"private"}}]}\r', '\n\r\ndata: {"choices":[{"delta":{"content":"สวั"}}]}\r\n\r\ndata: {"choices":[{"delta":{"content":"สดี"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n']), 'openai', () => count++);
  assert.equal(count, 1); assert.equal((await response.json()).choices[0].message.content, 'สวัสดี');
});
test('Gemini stream preserves grounding and excludes thought parts', async () => {
  let count = 0;
  const response = await readProviderStream(sse(['data: {"candidates":[{"content":{"parts":[{"text":"private","thought":true},{"text":"reply"}]}}]}\n\n', 'data: {"candidates":[{"finishReason":"STOP","groundingMetadata":{"groundingChunks":[{"web":{"uri":"https://example.test","title":"source"}}]}}]}\n\n']), 'gemini', () => count++);
  const body = await response.json(); assert.equal(count, 1); assert.equal(body.candidates[0].content.parts[0].text, 'reply'); assert.equal(body.candidates[0].groundingMetadata.groundingChunks.length, 1);
});
test('interrupted, malformed and empty streams are rejected rather than surfacing partial replies', async () => {
  for (const value of ['data: {"choices":[{"delta":{"content":"partial"}}]}\n\n', 'data: invalid\n\n', 'data: [DONE]\n\n', 'data: {"error":{"message":"private"}}\n\n']) await assert.rejects(readProviderStream(sse([value]), 'openai', () => {}));
});
test('nonstreaming provider responses and rejection preserve status and body', async () => {
  const response = Response.json({ error: 'provider' }, { status: 429 });
  assert.equal(await readProviderStream(response, 'openai', () => assert.fail()), response);
});
test('timing arrives before the complete sanitized reply, without transmitting partial dialogue', async () => {
  let finish;
  const response = timedChatResponse(async firstToken => { firstToken('groq'); await new Promise(resolve => { finish = resolve; }); return Response.json({ text: 'final only', scene: { change: false } }); });
  let provider;
  const reading = readChatResponse(response, value => { provider = value; });
  await new Promise(resolve => setImmediate(resolve)); assert.equal(provider, 'groq');
  finish(); const result = await reading; assert.equal(result.ok, true); assert.equal(result.data.text, 'final only');
});
test('streaming error status, transport failure and ordinary JSON remain controlled', async () => {
  const failed = await readChatResponse(timedChatResponse(async () => Response.json({ error: 'unavailable' }, { status: 503 })), () => {});
  assert.equal(failed.ok, false); assert.equal(failed.data.error, 'unavailable');
  const thrown = await readChatResponse(timedChatResponse(async () => { throw Error('private'); }), () => {});
  assert.equal(thrown.ok, false); assert.equal(thrown.data.error, 'Chat request failed');
  assert.equal((await readChatResponse(Response.json({ text: 'legacy' }), () => {})).data.text, 'legacy');
  await assert.rejects(readChatResponse(new Response('{"event":"first_token","provider":"groq"}\n', { headers: { 'Content-Type': 'application/x-ndjson' } }), () => {}));
});

const frame = (value, eol = '\n') => 'data: ' + JSON.stringify(value) + eol + eol;
const openai = (content, reason) => ({ choices: [{ delta: { content }, finish_reason: reason }] });
const gemini = (text, reason) => ({ candidates: [{ content: { parts: [{ text }] }, finishReason: reason }] });
const done = 'data: [DONE]\n\n';

test('successful Groq preserves stop and assembles fragmented UTF-8, multiline data, and usage metadata', async () => {
  const raw = ': heartbeat\r\n\r\n' +
    'data: {"choices":\r\ndata: [{"delta":{"content":"\u0e2a\u0e27\u0e31\u0e2a\u0e14\u0e35 \ud83c\udf1f"},"finish_reason":null}]}\r\n\r\n' +
    frame(openai('!', 'stop')) + frame({ choices: [], usage: { completion_tokens: 4 } }) + done;
  const bytes = encode(raw);
  const stream = new ReadableStream({ start(controller) { for (const byte of bytes) controller.enqueue(Uint8Array.of(byte)); controller.close(); } });
  const deltas = [];
  let first = 0;
  const res = await readProviderStream(new Response(stream, { headers: { 'Content-Type': 'text/event-stream' } }), 'openai', () => first++, v => deltas.push(v));
  const choice = (await res.json()).choices[0];
  assert.equal(choice.finish_reason, 'stop');
  assert.equal(choice.message.content, '\u0e2a\u0e27\u0e31\u0e2a\u0e14\u0e35 \ud83c\udf1f!');
  assert.equal(deltas.join(''), choice.message.content);
  assert.equal(first, 1);
});

test('successful Gemini preserves STOP across fragmented SSE with lone CR and grounding', async () => {
  const raw = frame(gemini('hello ', 'FINISH_REASON_UNSPECIFIED'), '\r') +
    frame(gemini('world'), '\r') +
    frame({ candidates: [{ finishReason: 'STOP', groundingMetadata: { groundingChunks: [{ web: { uri: 'https://example.test' } }] } }] }, '\r');
  const res = await readProviderStream(sse(raw.split('')), 'gemini', () => {});
  const candidate = (await res.json()).candidates[0];
  assert.equal(candidate.finishReason, 'STOP');
  assert.equal(candidate.content.parts[0].text, 'hello world');
  assert.equal(candidate.groundingMetadata.groundingChunks.length, 1);
});

test('despite transport termination, abnormal provider reasons cannot complete a partial reply', async () => {
  const cases = [
    ['openai', openai('private truncated', 'length'), done, 'length'],
    ['openai', openai('private blocked', 'content_filter'), done, 'blocked'],
    ['openai', openai('private continuation', 'tool_calls'), done, 'incomplete'],
    ['gemini', gemini('private truncated', 'MAX_TOKENS'), '', 'length'],
    ['gemini', gemini('private blocked', 'SAFETY'), '', 'blocked'],
    ['gemini', gemini('private blocked', 'PROHIBITED_CONTENT'), '', 'blocked'],
    ['gemini', gemini('private error', 'OTHER'), '', 'incomplete'],
    ['gemini', { ...gemini('private feedback'), promptFeedback: { blockReason: 'SAFETY' } }, '', 'blocked'],
  ];
  for (const [format, value, suffix, code] of cases) {
    const observed = [];
    await assert.rejects(readProviderStream(sse([frame(value), suffix]), format, () => assert.fail('abnormal terminal delta'), text => observed.push(text)), { name: 'ChatProviderOutputError', code });
    assert.deepEqual(observed, []);
  }
});

test('require normal provider finish and every required SSE terminal delimiter, not ordinary EOF', async () => {
  const cases = [
    ['openai', frame(openai('[slight')) + done],
    ['openai', frame(openai('[slight', 'stop'))],
    ['openai', frame(openai('partial', 'stop')) + 'data: [DONE]\n'],
    ['openai', frame(openai('partial', 'stop')) + 'data: [DONE]'],
    ['gemini', frame(gemini('partial'))],
    ['gemini', frame(gemini('partial', 'STOP')).trimEnd()],
    ['gemini', frame(gemini('partial', 'STOP')).slice(0, -1)],
  ];
  for (const [format, raw] of cases) {
    await assert.rejects(readProviderStream(sse([raw]), format, () => {}), { name: 'ChatProviderOutputError', code: 'incomplete' });
  }
});

test('an incomplete live provider attempt cancels upstream without relaying its terminal fragment', async () => {
  const relayed = [];
  let canceled = false, first = 0;
  const body = new ReadableStream({
    start(controller) {
      controller.enqueue(encode(frame(openai('Fine, '))));
      controller.enqueue(encode(frame(openai('[slight', 'length'))));
    },
    cancel() { canceled = true; },
  });
  await assert.rejects(readProviderStream(new Response(body, { headers: { 'Content-Type': 'text/event-stream' } }), 'openai', () => first++, text => relayed.push(text)), { name: 'ChatProviderOutputError', code: 'length' });
  assert.equal(canceled, true);
  assert.equal(body.locked, false);
  assert.deepEqual(relayed, ['Fine, ']);
  assert.equal(first, 1);
});
