import assert from 'node:assert/strict';
import { test } from 'node:test';
import { webcrypto } from 'node:crypto';
import * as contract from '../lib/chat-history.ts';
import { loadSceneModule } from './scene-module-loader.mjs';

const turn = () => new Promise(resolve => setImmediate(resolve));
const a = 'aaaabbbb-0000-0000-0000-000000000001', b = 'aaaabbbb-0000-0000-0000-000000000002';
const make = (id, title, time) => ({ id, title, updatedAt: time, cloud: true, messages: [{
  id: webcrypto.randomUUID(), from: 'me', text: title, timestamp: new Date(time).toISOString(), synced: true,
}] });
const deferred = () => { let resolve, reject; const promise = new Promise((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; };

function fixture({ unsaved = false, saved } = {}) {
  const original = [make(a, 'First', 200), make(b, 'Second', 100)];
  if (unsaved) { original[0].cloud = false; original[0].messages[0].synced = false; }
  const store = new Map([[contract.HISTORY_CACHE_KEY, JSON.stringify(saved ?? original)], [contract.HISTORY_ACTIVE_KEY, a]]);
  const localStorage = { getItem: key => store.get(key) ?? null, setItem: (key, value) => store.set(key, value), removeItem: key => store.delete(key) };
  const window = Object.assign(new EventTarget(), { setInterval: () => 1 });
  let identity = 'test-owner', session = null;
  const globals = { localStorage, window, crypto: webcrypto, queueMicrotask, AbortController, clearInterval() {} };
  const mutations = loadSceneModule('../lib/history-mutations.ts', { '@/lib/auth/fetch': { getAuthToken: () => identity }, '@/lib/chat-history': contract }, globals);
  const gets = [], deletes = [], puts = [];
  const client = {
    HistoryRequestError: class extends Error {},
    fetchHistory() { const d = deferred(); gets.push(d); return d.promise; },
    deleteCloudHistory(id) { const d = deferred(); deletes.push({ ...d, id }); return d.promise; },
    appendHistory(item) { const d = deferred(); puts.push({ ...d, id: item.id }); return d.promise; },
  };
  const react = {
    useReducer(reducer, initial) {
      const instance = session;
      instance.view ??= initial;
      return [instance.view, action => { instance.view = reducer(instance.view, action); }];
    },
    useRef(initial) { return session.refs[session.index++] ??= { current: initial }; },
    useCallback(fn) { return fn; }, useEffect(fn) { session.effects.push(fn); },
  };
  const loaded = loadSceneModule('../lib/use-conversation-history.ts', {
    react, '@/lib/auth/fetch': {getAuthToken:()=>identity,TOKEN_KEY:'vivian_auth_token'}, '@/lib/chat-history': contract, '@/lib/history-mutations': mutations, '@/lib/chat-history-client': client,
    '@/lib/startup-background': { scheduleBackgroundWork: () => () => {} },
  }, globals);
  const mount = async () => {
    const instance = { refs: [], effects: [] };
    function render(busy = false) {
      session = instance;
      instance.index = 0; instance.effects = [];
      const api = loaded.useConversationHistory(null, '', busy);
      instance.effects[0]();
      session = null;
      return api;
    }
    render();
    const close = instance.effects.find(fn => fn.toString().includes('mounted.current = true'))();
    await turn();
    render();
    return { render, close, get view() { return instance.view; } };
  };
  return { original, mount, gets, deletes, puts, window, setIdentity: value => { identity = value; }, cached: () => JSON.parse(store.get(contract.HISTORY_CACHE_KEY)) };
}

test('hold confirmation hides the exact row immediately, deduplicates DELETE and ignores GETs from before or during deletion', async () => {
  const f = fixture(), h = await f.mount();
  const api = h.render(); const before = api.refresh();
  const one = api.deleteConversation(b), two = api.deleteConversation(b);
  assert.equal(one, two);
  assert.deepEqual(Array.from(h.view.conversations, item => item.id), [a]);
  assert.equal(h.view.activeConversationId, a);
  assert.equal(f.cached().find(item => item.id === b)?.deletionUnconfirmed, true);
  await turn(); assert.deepEqual(f.deletes.map(item => item.id), [b]);
  f.gets[0].resolve(f.original); await before;
  assert.equal(h.view.conversations.some(item => item.id === b), false);
  const during = h.render().refresh();
  f.deletes[0].resolve(); assert.equal(await one, true);
  f.gets[1].resolve(f.original); await during;
  assert.equal(h.view.conversations.some(item => item.id === b), false);
  assert.equal(f.cached().some(item => item.id === b), false);
  h.close();
});

test('late failure restores the exact row, and only restores the old selection if its replacement is untouched', async () => {
  for (const activity of ['none', 'switch', 'type']) {
    const f = fixture(), h = await f.mount();
    const pending = h.render().deleteConversation(a); await turn();
    const fallback = h.view.activeConversationId;
    assert.notEqual(fallback, a); assert.equal(h.view.messages.length, 0);
    const api = h.render();
    if (activity === 'switch') { api.setActiveConversationId(b); api.setMessages(f.original[1].messages); }
    if (activity === 'type') api.setMessages(make(b, 'New message', 300).messages);
    h.render();
    f.deletes[0].reject(new Error('offline')); assert.equal(await pending, false);
    const restored = h.view.conversations.find(item => item.id === a);
    assert.equal(restored.title, 'First'); assert.deepEqual(Array.from(restored.messages, m => m.text), ['First']);
    assert.equal(h.view.activeConversationId, activity === 'switch' ? b : activity === 'type' ? fallback : a);
    assert.match(h.view.deleteNotice, /ลบแชตไม่สำเร็จ/);
    const retry = h.render().deleteConversation(a); await turn(); assert.equal(f.deletes.length, 2);
    f.deletes[1].resolve(); assert.equal(await retry, true);
    h.close();
  }
});

test('failure follows a route change or restores the cache while no hook is mounted', async () => {
  for (const mountBeforeFailure of [true, false]) {
    const f = fixture(), first = await f.mount();
    const pending = first.render().deleteConversation(b); await turn(); first.close();
    let next = mountBeforeFailure ? await f.mount() : null;
    if (next) assert.equal(next.view.conversations.some(item => item.id === b), false);
    f.deletes[0].reject(new Error('offline')); assert.equal(await pending, false);
    next ??= await f.mount();
    assert.equal(next.view.conversations.find(item => item.id === b)?.title, 'Second');
    assert.match(next.view.deleteNotice, /ลบแชตไม่สำเร็จ/);
    next.close();
  }
});

test('finish an in-flight create before DELETE; never send a delayed DELETE under a different login', async () => {
  for (const switchUser of [false, true]) {
    const f = fixture({ unsaved: true }), h = await f.mount();
    f.window.dispatchEvent(new Event('online')); await turn(); assert.equal(f.puts[0].id, a);
    const pending = h.render().deleteConversation(a);
    await turn(); assert.equal(f.deletes.length, 0);
    if (switchUser) f.setIdentity('different-owner');
    f.puts[0].resolve(); await turn();
    assert.equal(f.deletes.length, switchUser ? 0 : 1);
    if (!switchUser) f.deletes[0].resolve();
    assert.equal(await pending, !switchUser);
    h.close();
  }
});

test('a fresh document keeps unsettled local data without replaying the delete or implicitly reuploading it', async () => {
  const f = fixture({ unsaved: true }), h = await f.mount();
  const pending = h.render().deleteConversation(a); await turn(); h.close();
  const interrupted = f.cached().find(item => item.id === a);
  assert.equal(interrupted.deletionUnconfirmed, true); assert.equal(interrupted.messages[0].text, 'First');
  const reopened = fixture({ saved: f.cached() }), next = await reopened.mount();
  const refresh = next.render().refresh();
  reopened.gets[0].resolve([]); await refresh;
  assert.equal(next.view.conversations.find(item => item.id === a).messages[0].text, 'First');
  next.render(); reopened.window.dispatchEvent(new Event('online')); await turn();
  assert.equal(reopened.puts.length, 0); assert.equal(reopened.deletes.length, 0);
  next.close();
  f.deletes[0].resolve(); assert.equal(await pending, true); assert.equal(f.cached().some(item => item.id === a), false);
});

test('a fully synced row with an interrupted deletion disappears once a fresh GET confirms absence', async () => {
  const f = fixture(), h = await f.mount();
  const pending = h.render().deleteConversation(a); await turn(); h.close();
  const reopened = fixture({ saved: f.cached() }), next = await reopened.mount();
  const refresh = next.render().refresh();
  reopened.gets[0].resolve([f.original[1]]); await refresh;
  assert.equal(next.view.conversations.some(item => item.id === a), false);
  assert.notEqual(next.view.activeConversationId, a);
  assert.notEqual(next.view.messages[0]?.text, 'First');
  assert.equal(reopened.puts.length, 0); assert.equal(reopened.deletes.length, 0);
  next.close(); f.deletes[0].resolve(); await pending;
});
