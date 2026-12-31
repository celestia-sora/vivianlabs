import {readFile} from "node:fs/promises";
import assert from "node:assert/strict";
import {PGlite} from "@electric-sql/pglite";
const db=new PGlite();
try {
  await db.exec("create role anon;create role authenticated;create role service_role;");
  for (const name of ["20260829000000_vivian_memory","20260830000000_companion_state","20260901000000_memory_engagement",
    "20261108000000_memory_recall","20261110000000_add_memory_summary","20261201000000_memory_v2",
    "20261221000000_message_dots","20261222000000_memory_lifecycle"]) {
    await db.exec(await readFile("supabase/migrations/"+name+".sql","utf8"));
  }
  await db.exec(`alter table messages add column client_message_id uuid default gen_random_uuid();
    insert into companion_state(user_key,memory_summary,updated_at) values('a','A+B','2025-01-01'),('b','A+B','2025-01-01');
    insert into conversations(user_key,title) values('a','A+B'),('b','A+B');
    insert into messages(conversation_id,role,content,dots) select id,'user','About a+b','[{"topic":"A+B","quote":"a+b"}]' from conversations;
    insert into messages(conversation_id,role,content) select id,'assistant','reply' from conversations;
    insert into memories(user_key,memory,source_message_ids) select user_key,'derived',array[client_message_id::text] from conversations c join messages m on m.conversation_id=c.id where role='user';
    insert into memories(user_key,memory) values('a','A+B fact'),('b','A+B fact'),('a','independent');
    insert into memories(user_key,memory,supersedes_id) select 'a','previous',id from memories where user_key='a' and memory='A+B fact';`);
  const one=async(sql,args=[])=>Object.values((await db.query(sql,args)).rows[0])[0];
  const revise=(change=null,token=null)=>one("select vivian_revise('a','A+B',$1,$2)",[change,token]);
  assert.equal(await one("select count(*)::int from vivian_sleep_claim(1)"),1);
  assert.equal(await one("select count(*)::int from vivian_sleep_claim(5)"),1);
  const id=await one("select m.id from messages m join conversations c on c.id=m.conversation_id where user_key='a' and role='user'");
  assert.equal(await one("select vivian_followup('b',$1)",[id]),false);
  assert.equal(await one("select vivian_followup('a',$1)",[id]),true);
  assert.equal(await one("select vivian_followup('a',$1)",[id]),false);
  const indirect=await one("select vivian_revise('a','derived',null)");
  assert.equal(indirect.messages,2);
  assert.equal(await one("select has_function_privilege('anon','vivian_revise(text,text,text,text)','execute')"),false);
  const plan=await revise("Orion");
  assert.equal(plan.facts,3);
  assert.equal((await revise(null,plan.token)).stale,true);
  assert.equal((await revise("Orion",plan.token)).ok,true);
  assert.equal(await one("select content from messages where id=$1",[id]),"About Orion");
  assert.equal(await one("select superseded from memories where user_key='a' and memory='derived'"),true);
  assert.equal(await one("select vivian_undo('a')"),true);
  const again=await revise("Orion");
  await revise("Orion",again.token);
  await db.exec("update memories set memory='A+B revised',updated_at=clock_timestamp() where user_key='a' and memory='Orion fact'");
  assert.equal(await one("select vivian_undo('a')"),false);
  const forget=await one("select vivian_revise('a','Orion',null)");
  assert.equal(forget.messages,2);
  const direct=await revise();
  await db.exec("update memories set memory='A+B revised again' where user_key='a' and memory='A+B revised'");
  assert.equal((await revise(null,direct.token)).stale,true);
  const link=await one("select vivian_revise('a','Orion',null)");
  assert.equal((await one("select vivian_revise('a','Orion',null,$1)",[link.token])).ok,true);
  assert.equal((await revise(null,(await revise()).token)).ok,true);
  assert.equal(await one("select count(*)::int from memories where user_key='a'"),1);
  assert.equal(await one("select count(*)::int from memories where user_key='b'"),2);
  assert.equal(await one("select memory_summary from companion_state where user_key='a'"),null);
  assert.equal(await one("select memory_summary from companion_state where user_key='b'"),"A+B");
  assert.equal(await one("select vivian_undo('a')"),false);
  console.log("Lifecycle SQL passed");
} finally {await db.close();}
