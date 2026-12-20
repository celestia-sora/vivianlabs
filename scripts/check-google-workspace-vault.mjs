// Optional, local-only PostgreSQL WASM verification. No URL, credentials, or remote DB are used.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";

const resolveInFixture=createRequire(pathToFileURL(resolve("node_modules/.cache/workspace-sql/package.json")));
const pkg=await import(pathToFileURL(resolveInFixture.resolve("@electric-sql/pglite")).href);
const db=new pkg.PGlite();
try{
  await db.exec("create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;");
  const migration=await readFile(new URL("../supabase/migrations/20261220071429_google_calendar_gmail_owner.sql",import.meta.url),"utf8");
  await db.exec(migration);
  await db.query("insert into public.vivian_google_calendar_owner(owner_id,oauth_mode,flow,version,phase,sealed) values('existing-reader','testing',repeat('X',43),repeat('Y',43),'lease','preserved-read')");
  const writeMigration=await readFile(new URL("../supabase/migrations/20261220072652_google_workspace_confirmed_writes.sql",import.meta.url),"utf8");
  await db.exec(writeMigration);
  assert.deepEqual((await db.query("select grant_kind,sealed from public.vivian_google_calendar_owner where owner_id='existing-reader'")).rows,[{grant_kind:"read",sealed:"preserved-read"}]);
  await db.exec("delete from public.vivian_google_calendar_owner where owner_id='existing-reader'");
  const names=["vivian_google_calendar_owner","vivian_google_gmail_owner","vivian_google_workspace_approvals"];
  for(const name of names){
    const desc=await db.query("select relrowsecurity from pg_class where relname=$1",[name]);
    assert.deepEqual(desc.rows,[{relrowsecurity:true}]);
    for(const blocked of ["anon","authenticated"]){
      await db.exec("set role "+blocked);
      await assert.rejects(()=>db.query("select * from public."+name),error=>error.code==="42501");
      await db.exec("reset role");
    }
  }
  await db.exec("set role service_role");
  await db.exec("insert into public.vivian_google_calendar_owner(owner_id,oauth_mode,flow,version,phase,sealed) values('fixture-owner','testing',repeat('A',43),repeat('B',43),'lease','test-only-ciphertext')");
  const inserted=await db.query("select owner_id,phase,sealed from public.vivian_google_calendar_owner");
  assert.deepEqual(inserted.rows,[{owner_id:"fixture-owner",phase:"lease",sealed:"test-only-ciphertext"}]);
  assert.deepEqual((await db.query("select owner_id from public.vivian_google_gmail_owner")).rows,[]);
  await db.exec("insert into public.vivian_google_calendar_owner(owner_id,oauth_mode,flow,version,phase,sealed) values('fixture-owner','personal',repeat('D',43),repeat('B',43),'lease','separate-mode-ciphertext')");
  await assert.rejects(()=>db.query("update public.vivian_google_calendar_owner set phase='pending' where owner_id='fixture-owner' and oauth_mode='testing'"),error=>error.code==="23514");
  const success=await db.query("update public.vivian_google_calendar_owner set phase='refreshing',deadline=123,version=repeat('C',43) where owner_id='fixture-owner' and oauth_mode='testing' and version=repeat('B',43) returning version");
  assert.equal(success.rows.length,1);
  const lost=await db.query("update public.vivian_google_calendar_owner set deadline=456 where owner_id='fixture-owner' and oauth_mode='testing' and version=repeat('B',43) returning version");
  assert.equal(lost.rows.length,0);
  assert.deepEqual((await db.query("select phase from public.vivian_google_calendar_owner where oauth_mode='personal'")).rows,[{phase:"lease"}]);
  await db.exec("delete from public.vivian_google_calendar_owner where owner_id='fixture-owner'");
  assert.deepEqual((await db.query("select owner_id from public.vivian_google_calendar_owner")).rows,[]);
  await db.exec("insert into public.vivian_google_gmail_owner(owner_id,oauth_mode,grant_kind,flow,version,phase,sealed) values('owner','testing','read',repeat('E',43),repeat('F',43),'lease','read-vault'),('owner','testing','write',repeat('G',43),repeat('H',43),'lease','write-vault')");
  await db.exec("delete from public.vivian_google_gmail_owner where owner_id='owner' and grant_kind='write'");
  assert.deepEqual((await db.query("select grant_kind from public.vivian_google_gmail_owner where owner_id='owner'")).rows,[{grant_kind:"read"}]);
  await db.exec("insert into public.vivian_google_workspace_approvals(owner_id,product,oauth_mode,id,flow,receipt_hash,phase,deadline) values('owner','gmail','testing',repeat('I',43),repeat('J',43),repeat('K',43),'pending',1000)");
  const first=await db.query("update public.vivian_google_workspace_approvals set phase='running',deadline=2000 where owner_id='owner' and product='gmail' and oauth_mode='testing' and id=repeat('I',43) and phase='pending' and deadline>1 returning id");
  const replay=await db.query("update public.vivian_google_workspace_approvals set phase='running',deadline=3000 where owner_id='owner' and product='gmail' and oauth_mode='testing' and id=repeat('I',43) and phase='pending' and deadline>1 returning id");
  assert.equal(first.rows.length,1);
  assert.equal(replay.rows.length,0);
  console.log("Workspace SQL passed: permissions, existing read grant preservation, separate writes, Personal/Testing, and one-use approval CAS.");

  await db.exec("reset role");
  const sendMigration=await readFile(new URL("../supabase/migrations/20261220073822_google_gmail_send_approvals.sql",import.meta.url),"utf8");
  await db.exec(sendMigration);
  assert.deepEqual((await db.query("select grant_kind from public.vivian_google_gmail_owner order by grant_kind")).rows,[{grant_kind:"read"}]);
  await db.exec("reset role");
  for(const blocked of ["anon","authenticated"]){
    await db.exec("set role "+blocked);
    await assert.rejects(()=>db.query("select * from public.vivian_google_gmail_send_approvals"),error=>error.code==="42501");
    await db.exec("reset role");
  }
  await db.exec("set role service_role");
  await db.exec("insert into public.vivian_google_gmail_owner(owner_id,oauth_mode,grant_kind,flow,version,phase,sealed) values('owner','testing','send',repeat('O',43),repeat('P',43),'lease','send-vault')");
  await assert.rejects(()=>db.exec("insert into public.vivian_google_calendar_owner(owner_id,oauth_mode,grant_kind,flow,version,phase,sealed) values('owner','testing','send',repeat('O',43),repeat('P',43),'lease','wrong-calendar-vault')"),e=>e.code==="23514");
  assert.deepEqual((await db.query("select grant_kind from public.vivian_google_gmail_owner order by grant_kind")).rows,[{grant_kind:"read"},{grant_kind:"send"}]);
  await db.exec("insert into public.vivian_google_gmail_send_approvals(owner_id,oauth_mode,id,flow,receipt_hash,phase,deadline) values('owner','testing',repeat('L',43),repeat('M',43),repeat('N',43),'review',1000)");
  const status=()=>db.query("select phase,receipt_hash from public.vivian_google_gmail_send_approvals where owner_id='owner'");
  const claim=()=>db.query("update public.vivian_google_gmail_send_approvals set phase='starting',deadline=2000 where owner_id='owner' and id=repeat('L',43) and receipt_hash=repeat('N',43) and phase='review' and deadline>1 returning id");
  assert.equal((await claim()).rows.length,1);
  assert.equal((await claim()).rows.length,0);
  assert.equal((await db.query("update public.vivian_google_gmail_send_approvals set phase='google',deadline=3000,receipt_hash=repeat('Q',43) where owner_id='owner' and phase='starting' returning id")).rows.length,1);
  assert.deepEqual((await status()).rows,[{phase:"google",receipt_hash:"Q".repeat(43)}]);
  assert.equal((await db.query("update public.vivian_google_gmail_send_approvals set phase='finishing',deadline=4000 where owner_id='owner' and phase='google' and receipt_hash=repeat('N',43) returning id")).rows.length,0);
  assert.equal((await db.query("update public.vivian_google_gmail_send_approvals set phase='finishing',deadline=4000 where owner_id='owner' and phase='google' and receipt_hash=repeat('Q',43) returning id")).rows.length,1);
  await assert.rejects(()=>db.exec("insert into public.vivian_google_gmail_send_approvals(owner_id,oauth_mode,id,flow,receipt_hash,phase,deadline) values('owner','personal',repeat('A',43),repeat('B',43),repeat('C',43),'review',1000)"),
    error=>error.code==="23505");
  console.log("Workspace/Gmail SQL passed: independent grant kinds, role isolation, and cross-mode one-use send ledger.");
}finally{await db.close();}
