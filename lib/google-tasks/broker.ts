import { CALLBACK, SCOPES, exactGrant, hash, opaque, open, seal, type Actor, type Config } from "./policy.ts";

export type Phase = "pending" | "returned" | "claim" | "lease";
export type Row = { owner_id: string; txn: string; session_hash: string; browser_hash: string; phase: Phase; expires_at: string; box: string };
export type Store = {
  put(r: Row): Promise<void>;
  find(filter: Partial<Row>): Promise<Row | null>;
  advance(prev: Row, next: Row): Promise<boolean>;
  remove(filter: Partial<Row>): Promise<void>;
};
const net = () => ({redirect:"error",cache:"no-store",signal:AbortSignal.timeout(8000)} as const);
const context = (r: Row, c: Config) => JSON.stringify([CALLBACK,c.clientId,c.email,r.owner_id,r.txn,r.session_hash,r.browser_hash,r.phase,new Date(r.expires_at).getTime()]);
const active = (r: Row) => new Date(r.expires_at).getTime() > Date.now()+2000;
export class Failure extends Error { code: string; constructor(code: string) { super(code); this.code=code; } }
const fail = (code: string): never => { throw new Failure(code); };
type Fetch = typeof fetch;
export function broker(c: Config, db: Store, fetcher: Fetch = fetch) {
  function boxed(row: Row, plain: string) { return {...row,box:seal(c,context(row,c),plain)}; }
  const unpack = (r: Row) => open(c,context(r,c),r.box);
  async function start(a: Actor) {
    const binder=opaque(), state=opaque(), verifier=opaque();
    await db.put(boxed({ owner_id:a.id, txn:hash(state), browser_hash:hash(binder), session_hash:a.session,
      phase:"pending", expires_at:new Date(Date.now()+10*60000).toISOString(), box:"" }, verifier));
    const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
    url.search = new URLSearchParams({client_id:c.clientId,redirect_uri:CALLBACK,response_type:"code",scope:SCOPES.join(" "),
      access_type:"online",include_granted_scopes:"false",code_challenge:hash(verifier),code_challenge_method:"S256",
      state,login_hint:c.email,prompt:"select_account"}).toString();
    return {url:url.href,binder};
  }
  async function returned(q: URLSearchParams, binder: string) {
    const state = q.get("state") ?? "";
    if (!binder || q.getAll("state").length !== 1 || !/^[\w-]{43}$/.test(state)) return false;
    const r = await db.find({txn:hash(state),browser_hash:hash(binder),phase:"pending"});
    if (!r || !active(r)) return false;
    const code=q.get("code") ?? "";
    if (q.has("error") || q.getAll("code").length !== 1 || !/^[\x21-\x7e]{1,2048}$/.test(code)) {
      await db.remove({txn:r.txn,phase:"pending"}); return false;
    }
    return db.advance(r,boxed({...r,phase:"returned"},JSON.stringify([unpack(r),code])));
  }
  async function finish(a: Actor,binder: string) {
    if (!binder) return fail("expired");
    const r=await db.find({owner_id:a.id,session_hash:a.session,browser_hash:hash(binder),phase:"returned"});
    if (!r || !active(r)) return fail("expired");
    const [verifier,code] = JSON.parse(unpack(r)) as [string,string];
    const claim: Row = {...r,phase:"claim",box:""};
    if (!(await db.advance(r,claim))) return fail("expired");
    try {
      const raw=await fetcher("https://oauth2.googleapis.com/token",{...net(),method:"POST",body:new URLSearchParams({
        code,grant_type:"authorization_code",client_id:c.clientId,client_secret:c.secret,redirect_uri:CALLBACK,code_verifier:verifier
      })});
      if (!raw.ok) return fail("provider");
      const t=await raw.json();
      if (!t || t.token_type?.toLowerCase() !== "bearer" || !Number.isSafeInteger(t.expires_in) || t.expires_in < 30 ||
          typeof t.access_token !== "string" || !/^[A-Za-z0-9._~+/=-]{8,4096}$/.test(t.access_token)) return fail("provider");
      if (!exactGrant(t.scope) || t.refresh_token !== undefined) return fail("scope");
      const who=await fetcher("https://openidconnect.googleapis.com/v1/userinfo",{...net(),headers:{Authorization:"Bearer "+t.access_token}});
      if (!who.ok) return fail("provider");
      const id=await who.json();
      if (id?.email_verified !== true || typeof id.email !== "string" || id.email.toLowerCase() !== c.email ||
          typeof id.sub !== "string" || !/^[\x21-\x7e]{1,255}$/.test(id.sub)) return fail("account");
      if (!active(r)) return fail("expired");
      const expires_at=new Date(Date.now()+Math.min(t.expires_in*1000,30*60000)-5000).toISOString();
      if (!(await db.advance(claim,boxed({...claim,phase:"lease",expires_at}, t.access_token)))) return fail("expired");
    } catch(e) { await db.remove({txn:r.txn,phase:"claim"}); throw e; }
  }
  async function lease(a:Actor) {
    const r=await db.find({owner_id:a.id,session_hash:a.session,phase:"lease"});
    if (!r) return null;
    if (!active(r)) { await db.remove({txn:r.txn,phase:"lease"}); return null; }
    return {ownerId:a.id, accessToken:unpack(r),expiresAt:new Date(r.expires_at).getTime(),grantedScopes:[SCOPES[2]],txn:r.txn};
  }
  return {start, returned, finish, lease, disconnect: (a: Actor)=>db.remove({owner_id:a.id,session_hash:a.session})};
}
