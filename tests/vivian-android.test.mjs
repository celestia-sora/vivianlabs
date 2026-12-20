import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { hasVivianAndroid, notifyVivianAndroid } from "../lib/vivian-android.ts";

test("browser remains on its original camera and consent flows when the Android bridge is absent", () => {
  assert.equal(notifyVivianAndroid("camera"), false);
  assert.equal(hasVivianAndroid(),false);
  globalThis.window = {};
  try { assert.equal(notifyVivianAndroid("browser-connect"), false); }
  finally { delete globalThis.window; }
});

test("embedded Android receives only narrow, payload-free camera and browser-consent actions", () => {
  const messages=[];
  const bridge={postMessage(...args){assert.equal(this,bridge);messages.push(args);}};
  globalThis.window={VivianAndroid:bridge};
  try {
    assert.equal(notifyVivianAndroid("camera"),true);
    assert.equal(notifyVivianAndroid("browser-connect"),true);
    assert.equal(hasVivianAndroid(),true);
    assert.equal(notifyVivianAndroid("app-update"),true);
    assert.deepEqual(messages,[["camera"],["browser-connect"],["app-update"]]);
    bridge.postMessage=()=>{throw Error("unavailable bridge")};
    assert.throws(()=>notifyVivianAndroid("browser-connect"),/unavailable bridge/);
  } finally {delete globalThis.window;}
});

test("all five consent surfaces delegate before the OAuth request and retain the normal web redirect", async () => {
  for (const [path,send] of [
    ["google-tasks/tasks.tsx", 'await fetch("/api/google/tasks/"+action'],
    ["google-tasks/schedule/schedule.tsx", "await fetch(base+action"],
    ["workspace/[product]/workspace-product.tsx", "await fetchState(action)"],
    ["workspace/[product]/workspace-write.tsx", 'await request("start")'],
    ["workspace/[product]/gmail-send.tsx", 'await request("start")'],
  ]) {
    const source=await readFile(new URL("../app/integrations/"+path,import.meta.url),"utf8");
    const delegate=source.indexOf('notifyVivianAndroid("browser-connect")');
    const req=source.indexOf(send);
    assert.ok(delegate>=0&&req>delegate,path);
    assert.ok(source.indexOf("window.location.assign(url.href)")>req,path);
  }
  const companion=await readFile(new URL("../app/companion.tsx",import.meta.url),"utf8");
  assert.match(companion,/notifyVivianAndroid\("camera"\)[\s\S]{0,250}await startCamera\(\)/);
});
