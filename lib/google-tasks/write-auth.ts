import { CALLBACK, PAGE, exactGrant, hash, opaque, open, seal, type Actor, type Config } from "./policy.ts";
import { Failure, type Row, type Store } from "./broker.ts";

export const WRITE_COOKIE="__Host-vivian-tasks-write-bind";
export const WRITE_PAGE=PAGE+"/schedule";
export const WRITE_SCOPE="https://www.googleapis.com/auth/tasks";
export const WRITE_SCOPES=["openid","email",WRITE_SCOPE] as const;
export const writeEnabled=(env:Record<string,string|undefined>=process.env)=>env.VIVIAN_TASKS_PROD_WRITE_ENABLED==="1";
const identityEndpoint="https://openidconnect.googleapis.com/v1/userinfo";
const tokenEndpoint="https://oauth2.googleapis.com/token";
const opaquePattern=/^[\w-]{43}$/;
const tokenPattern=/^[A-Za-z0-9._~+/=-]{8,4096}$/;
const identityPattern=/^[\x21-\x7e]{1,255}$/;
const LIMIT={testing:7*86400000,personal:90*86400000}, LOCK=15_000, NETWORK_TIMEOUT=6000;
export type WriteMode=keyof typeof LIMIT;
export function writeMode(c:Config,env:Record<string,string|undefined>=process.env):WriteMode|null{
  if(env.VIVIAN_TASKS_OAUTH_PERSONAL_MODE!=="1")return "testing";
  // No Personal fallback to Testing credentials, even if this module is used with an older base config.
  return c.clientId===env.VIVIAN_TASKS_PERSONAL_CLIENT_ID&&c.secret===env.VIVIAN_TASKS_PERSONAL_CLIENT_SECRET?"personal":null;
}
const credential=(v:unknown):v is string=>typeof v==="string"&&tokenPattern.test(v);
type Secret={v:2;access:string;accessAt:number;refresh:string;sub:string;scope:typeof WRITE_SCOPE;waitUntil:number};
function accessAt(t:Record<string,unknown>,at:number){
  if(typeof t.token_type!=="string"||t.token_type.toLowerCase()!=="bearer"||
     typeof t.expires_in!=="number"||!Number.isSafeInteger(t.expires_in)||t.expires_in<30||!credential(t.access_token))return fail("provider");
  return at+Math.min(t.expires_in,3600)*1000-5000;
}
function grantExpiry(t:Record<string,unknown>,at:number,limit:number){
  if(!Object.hasOwn(t,"refresh_token_expires_in"))return limit;
  const sec=t.refresh_token_expires_in;
  if(typeof sec!=="number"||!Number.isSafeInteger(sec)||sec<1)return fail("provider");
  return Math.min(limit,at+Math.min(sec,90*86400)*1000);
}
const options=()=>({redirect:"error",cache:"no-store",signal:AbortSignal.timeout(6000)} as const);
const fail=(code:string):never=>{throw new Failure(code);};
export type Grant={ownerId:string;txn:string;expiresAt:number;accessToken:string;grantedScopes:readonly [typeof WRITE_SCOPE]};
type Read={ownerId:string;accessToken:string;expiresAt:number;grantedScopes:readonly string[]};
const purpose=(id:string)=>"tasks-write-grant-v1:"+hash(id);
export const taskWriteJournalOwner=(id:string)=>"tasks-write-journal-v1:"+hash(id);

export function writeCookie(req:Request) {
  const matches=(req.headers.get("cookie")??"").split(";").map(x=>x.trim()).filter(x=>x.startsWith(WRITE_COOKIE+"="));
  if(matches.length!==1)return "";
  const val=matches[0].slice(WRITE_COOKIE.length+1);
  return opaquePattern.test(val)?val:"";
}
export function isExactWriteGrant(scope:unknown) {
  if(typeof scope!=="string"||scope.length>512)return false;
  const list=new Set(scope.trim().split(/\s+/).map(s=>s==="https://www.googleapis.com/auth/userinfo.email"?"email":s));
  return list.size===WRITE_SCOPES.length&&WRITE_SCOPES.every(s=>list.has(s));
}
export function writeOAuth(c:Config,db:Store,fetcher:typeof fetch=fetch, now=Date.now, mode=writeMode(c)) {
  const nowExpiry=(r:Row)=>Date.parse(r.expires_at)>now()+5000;
  const ctx=(r:Row)=>JSON.stringify(["google-tasks-write-grant-v1",mode,CALLBACK,c.clientId,c.email,r.owner_id,r.txn,r.session_hash,r.browser_hash,r.phase,Date.parse(r.expires_at)]);
  const boxed=(r:Row,payload:unknown)=>({...r,box:seal(c,ctx(r),JSON.stringify(payload))});
  const unpack=(r:Row)=>JSON.parse(open(c,ctx(r),r.box));
  async function subject(accessToken:string) {
    if(!tokenPattern.test(accessToken))return fail("account");
    const who=await fetcher(identityEndpoint,{...options(),headers:{Authorization:"Bearer "+accessToken}});
    if(!who.ok)return fail("account");
    const id=await who.json();
    if(id?.email_verified!==true||typeof id.email!=="string"||id.email.toLowerCase()!==c.email||
       typeof id.sub!=="string"||!identityPattern.test(id.sub))return fail("account");
    return id.sub as string;
  }
  async function start(a:Actor,read:Read|null) {
    if(!mode||!read||read.ownerId!==a.id||read.expiresAt<=now()+5000||read.grantedScopes.length!==1||
       !exactGrant(["openid","email",read.grantedScopes[0]].join(" ")))return fail("connect-read-first");
    const expectedSub=await subject(read.accessToken);
    const binder=opaque(),state=opaque(),verifier=opaque();
    const row:Row={owner_id:purpose(a.id),txn:hash(state),browser_hash:hash(binder),session_hash:a.session,
      phase:"pending",expires_at:new Date(now()+10*60000).toISOString(),box:""};
    await db.put(boxed(row,{verifier,expectedSub}));
    const url=new URL("https://accounts.google.com/o/oauth2/v2/auth");
    url.search=new URLSearchParams({client_id:c.clientId,redirect_uri:CALLBACK,response_type:"code",scope:WRITE_SCOPES.join(" "),
      access_type:"offline",include_granted_scopes:"false",prompt:"consent select_account",state,login_hint:c.email,
      code_challenge:hash(verifier),code_challenge_method:"S256"}).toString();
    return {url:url.href,binder};
  }
  // Return null for a non-write callback; central dispatcher may then try the read binder.
  async function returned(q:URLSearchParams,binder:string):Promise<boolean|null>{
    const state=q.get("state")??"";
    if(!mode||!opaquePattern.test(binder)||q.getAll("state").length!==1||!opaquePattern.test(state))return null;
    const row=await db.find({txn:hash(state),browser_hash:hash(binder),phase:"pending"});
    if(!row?.owner_id.startsWith("tasks-write-grant-v1:"))return null;
    if(!nowExpiry(row))return false;
    const code=q.get("code")??"";
    if(q.has("error")||q.getAll("code").length!==1||!/^[\x21-\x7e]{1,2048}$/.test(code)){
      await db.remove({owner_id:row.owner_id,txn:row.txn,phase:"pending"});return false;
    }
    const raw=unpack(row);
    return db.advance(row,boxed({...row,phase:"returned"},{...raw,code}));
  }
  async function finish(a:Actor,binder:string) {
    if(!mode||!opaquePattern.test(binder))return fail("expired");
    const row=await db.find({owner_id:purpose(a.id),session_hash:a.session,browser_hash:hash(binder),phase:"returned"});
    if(!row||!nowExpiry(row))return fail("expired");
    const raw=unpack(row);
    if(!opaquePattern.test(raw?.verifier)||typeof raw.code!=="string"||!identityPattern.test(raw.expectedSub))return fail("expired");
    const claim:Row={...row,phase:"claim",box:""};
    if(!(await db.advance(row,claim)))return fail("expired");
    try{
      const issued=now();
      const token=await fetcher(tokenEndpoint,{...options(),method:"POST",body:new URLSearchParams({
        code:raw.code,grant_type:"authorization_code",client_id:c.clientId,client_secret:c.secret,redirect_uri:CALLBACK,code_verifier:raw.verifier,
      })});
      if(!token.ok)return fail("provider");
      const t=await token.json();
      if(!t||!isExactWriteGrant(t.scope))return fail("scope");
      const accessExpiry=accessAt(t,issued);
      if(!credential(t.refresh_token))return fail("consent");
      const deadline=grantExpiry(t,issued,issued+LIMIT[mode]);
      const sub=await subject(t.access_token);
      if(sub!==raw.expectedSub)return fail("account");
      if(!nowExpiry(row)||deadline<=now()+5000)return fail("expired");
      const expires_at=new Date(deadline).toISOString();
      const secret:Secret={v:2,access:t.access_token,accessAt:accessExpiry,refresh:t.refresh_token,sub,scope:WRITE_SCOPE,waitUntil:0};
      const ready=boxed({...claim,txn:opaque(),phase:"lease",expires_at},secret);
      if(!(await db.advance(claim,ready)))return fail("expired");
    }catch(e){await db.remove({owner_id:row.owner_id,txn:row.txn,phase:"claim"});throw e;}
  }
  const rowKey=(r:Row)=>({owner_id:r.owner_id,txn:r.txn,phase:r.phase});
  async function persisted(a:Actor){
    if(!mode)return null;
    const r=await db.find({owner_id:purpose(a.id),phase:"lease"});
    if(!r)return null;
    if(!nowExpiry(r)){await db.remove(rowKey(r));return null;}
    let p:Secret;
    try{p=unpack(r);}catch{await db.remove(rowKey(r));return null;}
    if(p?.v!==2||p.scope!==WRITE_SCOPE||!credential(p.access)||!credential(p.refresh)||
       typeof p.sub!=="string"||!identityPattern.test(p.sub)||!Number.isSafeInteger(p.accessAt)||!Number.isSafeInteger(p.waitUntil))return null;
    return {r,p};
  }
  const status=async(a:Actor)=>!!(await persisted(a));
  function project(a:Actor,r:Row,p:Secret):Grant {
    return {ownerId:a.id,accessToken:p.access,expiresAt:Math.min(p.accessAt,Date.parse(r.expires_at)),grantedScopes:[WRITE_SCOPE],txn:r.txn};
  }
  async function lease(a:Actor):Promise<Grant|null>{
    const found=await persisted(a);
    if(!found)return null;
    const {r,p}=found, issued=now();
    if(p.waitUntil===0&&p.accessAt>issued+12_000&&Date.parse(r.expires_at)>issued+12_000)return project(a,r,p);
    if(p.waitUntil>issued)return fail("retry");
    const claim=boxed({...r,txn:opaque()},{...p,waitUntil:issued+LOCK});
    if(!(await db.advance(r,claim)))return fail("retry");
    const revoke=async()=>{
      if(!(await db.find(rowKey(claim))))return fail("retry");
      await db.remove(rowKey(claim));return fail("reconnect");
    };
    if(now()>=issued+LOCK-NETWORK_TIMEOUT)return fail("retry");
    const res=await fetcher(tokenEndpoint,{...options(),method:"POST",body:new URLSearchParams({
      grant_type:"refresh_token",client_id:c.clientId,client_secret:c.secret,refresh_token:p.refresh,
    })});
    const data=await res.json().catch(()=>null);
    if(!res.ok){
      if(res.status===400&&data?.error==="invalid_grant")return revoke();
      return fail("unavailable");
    }
    if(!data||typeof data!=="object"||Array.isArray(data))return fail("unavailable");
    if(Object.hasOwn(data,"scope")&&!isExactWriteGrant(data.scope))return revoke();
    if(Object.hasOwn(data,"refresh_token")&&!credential(data.refresh_token))return revoke();
    const accessExpiry=accessAt(data,issued), expires=grantExpiry(data,issued,Date.parse(r.expires_at));
    if(expires<=now()+5000||now()>=issued+LOCK)return fail("retry");
    const updated:Secret={...p,access:data.access_token,accessAt:accessExpiry,refresh:data.refresh_token??p.refresh,waitUntil:0};
    const released=boxed({...claim,txn:opaque(),expires_at:new Date(expires).toISOString()},updated);
    if(!(await db.advance(claim,released)))return fail("retry");
    return project(a,released,updated);
  }
  async function current(a:Actor,txn:string) {
    const r=await db.find({owner_id:purpose(a.id),txn,phase:"lease"});
    return !!r&&nowExpiry(r);
  }
  // Disconnecting the main integration also drops the known owner's separate recent write grant.
  const disconnect=(a:Actor)=>db.remove({owner_id:purpose(a.id)});
  return {start,returned,finish,status,lease,current,disconnect};
}
