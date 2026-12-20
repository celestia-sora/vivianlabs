import { CALLBACK, SCOPES, exactGrant, hash, opaque, open, seal, type Actor, type Config } from "./policy.ts";

export type Phase = "pending" | "returned" | "claim" | "lease";
export type Row = { owner_id: string; txn: string; session_hash: string; browser_hash: string; phase: Phase; expires_at: string; box: string };
export type Store = {
  put(r: Row): Promise<void>;
  find(filter: Partial<Row>): Promise<Row | null>;
  advance(prev: Row, next: Row): Promise<boolean>;
  remove(filter: Partial<Row>): Promise<void>;
};
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const DAY = 86400_000;
const TESTING_CAP = 7*DAY, PERSONAL_CAP = 90*DAY;
const REFRESH_LOCK = 15_000;
const NETWORK_TIMEOUT = 5_000;
const net = () => ({redirect:"error",cache:"no-store",signal:AbortSignal.timeout(NETWORK_TIMEOUT)} as const);
const context = (r: Row, c: Config) => JSON.stringify([CALLBACK,c.clientId,c.email,r.owner_id,r.txn,r.session_hash,r.browser_hash,r.phase,new Date(r.expires_at).getTime(),...(c.personalMode ? ["google-personal-v1"] : [])]);
export class Failure extends Error { code: string; constructor(code: string) { super(code); this.code=code; } }
const fail = (code: string): never => { throw new Failure(code); };
type Payload = { v: 1; access: string; accessAt: number; refresh: string; waitUntil: number };
const credential = (v: unknown): v is string => typeof v === "string" && /^[A-Za-z0-9._~+/=-]{8,4096}$/.test(v);
function accessExpiry(t: Record<string, unknown>, issuedAt: number) {
  if (typeof t.token_type !== "string" || t.token_type.toLowerCase() !== "bearer" ||
      typeof t.expires_in !== "number" || !Number.isSafeInteger(t.expires_in) || t.expires_in < 30 ||
      !credential(t.access_token)) return fail("unavailable");
  return issuedAt + Math.min(3600,t.expires_in)*1000 - 5000;
}
function grantExpiry(t: Record<string, unknown>, issuedAt: number, limit: number) {
  if (!Object.hasOwn(t,"refresh_token_expires_in")) return limit;
  const sec = t.refresh_token_expires_in;
  if (typeof sec !== "number" || !Number.isSafeInteger(sec) || sec < 1) return fail("unavailable");
  return Math.min(limit,issuedAt+Math.min(sec,PERSONAL_CAP/1000)*1000);
}
export function broker(c: Config, db: Store, fetcher: typeof fetch = fetch, now = Date.now) {
  const active = (r: Row) => Date.parse(r.expires_at) > now()+2000;
  function boxed(row: Row, plain: string) { return {...row,box:seal(c,context(row,c),plain)}; }
  const unpack = (r: Row) => open(c,context(r,c),r.box);
  const rowKey = (r: Row) => ({owner_id:r.owner_id,txn:r.txn,phase:r.phase});
  async function start(a: Actor) {
    const binder=opaque(), state=opaque(), verifier=opaque();
    await db.put(boxed({owner_id:a.id,txn:hash(state),browser_hash:hash(binder),session_hash:a.session,
      phase:"pending",expires_at:new Date(now()+600_000).toISOString(),box:""}, verifier));
    const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
    url.search = new URLSearchParams({client_id:c.clientId,redirect_uri:CALLBACK,response_type:"code",scope:SCOPES.join(" "),
      access_type:"offline",include_granted_scopes:"false",code_challenge:hash(verifier),code_challenge_method:"S256",
      state,login_hint:c.email,prompt:"consent select_account"}).toString();
    return {url:url.href,binder};
  }
  async function returned(q: URLSearchParams, binder: string) {
    const state=q.get("state") ?? "";
    if (!binder || q.getAll("state").length!==1 || !/^[\w-]{43}$/.test(state)) return false;
    const r=await db.find({txn:hash(state),browser_hash:hash(binder),phase:"pending"});
    if (!r || !active(r)) return false;
    const code=q.get("code") ?? "";
    if (q.has("error") || q.getAll("code").length!==1 || !/^[\x21-\x7e]{1,2048}$/.test(code)) {
      await db.remove(rowKey(r)); return false;
    }
    return db.advance(r,boxed({...r,phase:"returned"},JSON.stringify([unpack(r),code])));
  }
  async function finish(a: Actor, binder: string) {
    if (!binder) return fail("expired");
    const r=await db.find({owner_id:a.id,session_hash:a.session,browser_hash:hash(binder),phase:"returned"});
    if (!r || !active(r)) return fail("expired");
    const [verifier,code]=JSON.parse(unpack(r)) as [string,string];
    const claim: Row={...r,phase:"claim",box:""};
    if (!(await db.advance(r,claim))) return fail("expired");
    try {
      const issuedAt=now();
      const raw=await fetcher(TOKEN_URL,{...net(),method:"POST",body:new URLSearchParams({
        code,grant_type:"authorization_code",client_id:c.clientId,client_secret:c.secret,redirect_uri:CALLBACK,code_verifier:verifier
      })});
      if (!raw.ok) return fail("provider");
      const t=await raw.json();
      if (!t || !exactGrant(t.scope)) return fail("scope");
      const accessAt=accessExpiry(t,issuedAt);
      if (!credential(t.refresh_token)) return fail("consent");
      const deadline=grantExpiry(t,issuedAt,issuedAt+(c.personalMode ? PERSONAL_CAP : TESTING_CAP));
      const who=await fetcher("https://openidconnect.googleapis.com/v1/userinfo",{...net(),headers:{Authorization:"Bearer "+t.access_token}});
      if (!who.ok) return fail("provider");
      const id=await who.json();
      if (id?.email_verified!==true || typeof id.email!=="string" || id.email.toLowerCase()!==c.email ||
          typeof id.sub!=="string" || !/^[\x21-\x7e]{1,255}$/.test(id.sub)) return fail("account");
      if (!active(r) || deadline<=now()+5000) return fail("expired");
      const row=boxed({...claim,phase:"lease",txn:opaque(),expires_at:new Date(deadline).toISOString()},
        JSON.stringify({v:1,access:t.access_token,accessAt,refresh:t.refresh_token,waitUntil:0} satisfies Payload));
      if (!(await db.advance(claim,row))) return fail("expired");
    } catch(e) { await db.remove(rowKey(claim)); throw e; }
  }
  async function grant(a: Actor) {
    const r=await db.find({owner_id:a.id,phase:"lease"});
    if (!r) return null;
    if (!active(r)) { await db.remove(rowKey(r)); return null; }
    let value: Payload;
    try { value=JSON.parse(unpack(r)); }
    catch { return null; } // Legacy online-only access token or obsolete vault key, requires explicit reconnect.
    if (value?.v!==1 || !credential(value.refresh) || !credential(value.access) ||
        !Number.isSafeInteger(value.accessAt) || !Number.isSafeInteger(value.waitUntil)) return null;
    return {r,value};
  }
  const status=async(a: Actor)=>!!(await grant(a));
  function projection(r: Row, data: Payload, renewed: boolean) {
    return {ownerId:r.owner_id,accessToken:data.access,expiresAt:Math.min(data.accessAt,Date.parse(r.expires_at)),
      grantedScopes:[SCOPES[2]],txn:r.txn,renewed};
  }
  async function renew(r: Row, data: Payload) {
    const issuedAt=now();
    if (data.waitUntil>issuedAt) return fail("retry");
    const held=boxed({...r,txn:opaque()},JSON.stringify({...data,waitUntil:issuedAt+REFRESH_LOCK}));
    if (!(await db.advance(r,held))) return fail("retry"); // Concurrent read may call again; no second network exchange.
    const stillHeld=async()=>!!(await db.find(rowKey(held)));
    const rejectGrant=async()=>{
      if (!await stillHeld()) return fail("retry");
      await db.remove(rowKey(held));
      return fail("reconnect");
    };
    // DB congestion must not start a Google request whose network deadline outlives our claim.
    if (now() >= issuedAt+REFRESH_LOCK-NETWORK_TIMEOUT) return fail("retry");
    // No scope request on refresh: inherit exactly the verified authorization. No new sign-in or redirect.
    const res=await fetcher(TOKEN_URL,{...net(),method:"POST",body:new URLSearchParams({
      grant_type:"refresh_token",client_id:c.clientId,client_secret:c.secret,refresh_token:data.refresh
    })});
    const t=await res.json().catch(()=>null);
    if (!res.ok) {
      if (res.status===400 && t?.error==="invalid_grant") return rejectGrant();
      return fail("unavailable"); // Keep encrypted old grant behind a short server-side cooldown.
    }
    if (!t || typeof t!=="object" || Array.isArray(t)) return fail("unavailable");
    if (Object.hasOwn(t,"scope") && !exactGrant(t.scope)) return rejectGrant();
    if (Object.hasOwn(t,"refresh_token") && !credential(t.refresh_token)) return rejectGrant();
    const accessAt=accessExpiry(t,issuedAt), expiry=grantExpiry(t,issuedAt,Date.parse(r.expires_at));
    if (now()>=issuedAt+REFRESH_LOCK || expiry<=now()+5000) return fail("retry");
    const next: Payload={v:1,access:t.access_token,accessAt,refresh:t.refresh_token??data.refresh,waitUntil:0};
    const released=boxed({...held,txn:opaque(),expires_at:new Date(expiry).toISOString()},JSON.stringify(next));
    if (!(await db.advance(held,released))) return fail("retry"); // Disconnect or relink won; never expose stale results.
    return projection(released,next,true);
  }
  async function lease(a: Actor, rejectedTxn?: string) {
    const g=await grant(a);
    if (!g) return null;
    const {r,value}=g;
    // Leave a request worth of margin; do not call MCP with a token that is about to expire.
    if (r.txn!==rejectedTxn && value.accessAt>now()+12_000 &&
        Date.parse(r.expires_at)>now()+12_000 && value.waitUntil===0) return projection(r,value,false);
    return renew(r,value);
  }
  async function current(a: Actor, txn:string) {
    const r=await db.find({owner_id:a.id,txn,phase:"lease"});
    return !!r && active(r);
  }
  return {start,returned,finish,status,lease,current,disconnect:(a: Actor)=>db.remove({owner_id:a.id})};
}
