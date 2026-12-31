import { test } from "node:test";
import assert from "node:assert/strict";
import { buildDots, cleanTopic, dotContext, dotHighlights, focusedSegments, validateSegments } from "../lib/dots.ts";
import { mergeHistory } from "../lib/chat-history.ts";

const turn = (n,text,from="me") => ({ id:String(n), text, from, timestamp:new Date(n*60000).toISOString() });
const thread = (id,...messages) => ({id, messages, updatedAt:1, title:id});

test("one timeline retains reply ownership, episodes and multi-topic links", () => {
  const {rows, topics} = buildDots([
    thread("a",turn(1,"แก้ Vivian จนปวดหัวมาก พรุ่งนี้ประชุมกับลูกค้า"),turn(3,"ok","vivian")),
    thread("b",turn(2,"กินอะไร"),turn(4,"ทำอาหาร"),turn(5,"Vivian"))
  ]);
  assert.deepEqual(rows.map(r=>r.message.id),["1","2","3","4","5"]);
  assert.deepEqual([...topics.get("Vivian").related],["Health","Work"]);
  assert.equal(topics.get("Health").latest,"ปวดหัวมาก");
  assert.deepEqual(rows[2].segments,rows[0].segments);
  assert.equal(rows[3].divider,false);
  assert.equal(rows[4].divider,true);
  assert.equal(topics.get("Food").count,2);
});

test("casual one-offs stay ungrouped and manual removal survives refresh", () => {
  const local = thread("a",{...turn(1,"Vivian"),dots:[]},turn(2,"Vivian"));
  const cloud = thread("a",turn(1,"Vivian"),turn(2,"Vivian"));
  assert.equal(buildDots(mergeHistory([cloud],[local])).topics.size,0);
  assert.equal(buildDots([]).rows.length,0);
});

test("model evidence must be verbatim and use bounded labels", () => {
  assert.equal(cleanTopic("A\nB"),"");
  assert.equal(cleanTopic("x".repeat(49)),"");
  assert.deepEqual(validateSegments([{topic:"งาน",quote:"ประชุม"},{topic:"Food",quote:"sushi"}],"ประชุมพรุ่งนี้"),
    [{topic:"งาน",quote:"ประชุม"}]);
});

test("focus limits context, global recall picks earlier excerpts, retry sends only one copy", () => {
  const current = turn(50,"Vivian");
  const {rows} = buildDots([thread("a",turn(1,"แก้ Vivian จนปวดหัวมาก พรุ่งนี้ประชุมกับลูกค้า"),
    ...Array.from({length:30},(_,i)=>turn(i+2,"food")),current)]);
  assert.equal(dotContext(rows,current,null)[0].text,"แก้ Vivian");
  assert.deepEqual(dotContext(rows,current,"Vivian").map(m=>m.id),["1","50"]);
  assert.equal(dotContext(rows,current,null).at(-1),current);
});

test("focused turns retain related topics, only matching fragments return in followups", () => {
  const text = "ตกลงใช้ Vivian จนปวดหัวมาก พรุ่งนี้ประชุมลูกค้า";
  const dots = focusedSegments(text,"Vivian");
  const {rows} = buildDots([thread("a",{...turn(1,text),dots})]);
  assert.deepEqual(dots.map(s=>s.topic), ["Vivian","Health","Work"]);
  assert.deepEqual(dotHighlights(rows,"Vivian").decisions,["ตกลงใช้ Vivian"]);
  assert.equal(dotContext(rows,turn(2,"ต่อเลย"),"Health")[0].text,"ปวดหัวมาก");
});

test("calendar, pending work and custom topic queries retrieve earlier evidence", () => {
  const older = {...turn(1,"ยังไม่ได้ส่งแบบ"),timestamp:"2026-01-02T12:00:00",dots:[{topic:"Orion",quote:"ยังไม่ได้ส่งแบบ"}]};
  const {rows} = buildDots([thread("a",older,...Array.from({length:20},(_,i)=>({...turn(i+3000,"ok"),timestamp:"2026-01-03T06:00:00"})))]);
  for (const query of ["เมื่อวานคุยอะไร","งานค้าง","Orion"]) {
    const current = {...turn(5000,query),timestamp:"2026-01-03T07:00:00"};
    assert.equal(dotContext(rows,current,null)[0].id,older.id);
  }
});
