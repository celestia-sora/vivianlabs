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
const nowExpiry=(r:Row)=>Date.parse(r.expires_at)>Date.now()+5000;
const options=()=>({redirect:"error",cache:"no-store",signal:AbortSignal.timeout(6000)} as const);
const fail=(code:string):never=>{throw new Failure(code);};
export type Grant={ownerId:string;txn:string;expiresAt:number;accessToken:string;grantedScopes:readonly [typeof WRITE_SCOPE]};
type Read={ownerId:string;accessToken:string;expiresAt:number;grantedScopes:readonly string[]};
const purpose=(c:Config,id:string)=>"tasks-write-grant-v1:"+hash(JSON.stringify([id,c.clientId]));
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
export function writeOAuth(c:Config,db:Store,fetcher:typeof fetch=fetch) {
  const ctx=(r:Row)=>JSON.stringify(["google-tasks-write-grant-v1",CALLBACK,c.clientId,c.email,r.owner_id,r.txn,r.session_hash,r.browser_hash,r.phase,Date.parse(r.expires_at)]);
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
    if(!read||read.ownerId!==a.id||read.expiresAt<=Date.now()+5000||read.grantedScopes.length!==1||
       !exactGrant(["openid","email",read.grantedScopes[0]].join(" ")))return fail("connect-read-first");
    const expectedSub=await subject(read.accessToken);
    const binder=opaque(),state=opaque(),verifier=opaque();
    const row:Row={owner_id:purpose(c,a.id),txn:hash(state),browser_hash:hash(binder),session_hash:a.session,
      phase:"pending",expires_at:new Date(Date.now()+10*60000).toISOString(),box:""};
    await db.put(boxed(row,{verifier,expectedSub}));
    const url=new URL("https://accounts.google.com/o/oauth2/v2/auth");
    url.search=new URLSearchParams({client_id:c.clientId,redirect_uri:CALLBACK,response_type:"code",scope:WRITE_SCOPES.join(" "),
      access_type:"online",include_granted_scopes:"false",prompt:"consent select_account",state,login_hint:c.email,
      code_challenge:hash(verifier),code_challenge_method:"S256"}).toString();
    return {url:url.href,binder};
  }
  // Return null for a non-write callback; central dispatcher may then try the read binder.
  async function returned(q:URLSearchParams,binder:string):Promise<boolean|null>{
    const state=q.get("state")??"";
    if(!opaquePattern.test(binder)||q.getAll("state").length!==1||!opaquePattern.test(state))return null;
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
    if(!opaquePattern.test(binder))return fail("expired");
    const row=await db.find({owner_id:purpose(c,a.id),session_hash:a.session,browser_hash:hash(binder),phase:"returned"});
    if(!row||!nowExpiry(row))return fail("expired");
    const raw=unpack(row);
    if(!opaquePattern.test(raw?.verifier)||typeof raw.code!=="string"||!identityPattern.test(raw.expectedSub))return fail("expired");
    const claim:Row={...row,phase:"claim",box:""};
    if(!(await db.advance(row,claim)))return fail("expired");
    try{
      const token=await fetcher(tokenEndpoint,{...options(),method:"POST",body:new URLSearchParams({
        code:raw.code,grant_type:"authorization_code",client_id:c.clientId,client_secret:c.secret,redirect_uri:CALLBACK,code_verifier:raw.verifier,
      })});
      if(!token.ok)return fail("provider");
      const t=await token.json();
      if(t?.token_type?.toLowerCase()!=="bearer"||typeof t.access_token!=="string"||!tokenPattern.test(t.access_token)||
         !Number.isSafeInteger(t.expires_in)||t.expires_in<30)return fail("provider");
      if(!isExactWriteGrant(t.scope)||t.refresh_token!==undefined)return fail("scope");
      const sub=await subject(t.access_token);
      if(sub!==raw.expectedSub)return fail("account");
      if(!nowExpiry(row))return fail("expired");
      const expires_at=new Date(Date.now()+Math.min(t.expires_in*1000,30*60000)-5000).toISOString();
      if(!(await db.advance(claim,boxed({...claim,phase:"lease",expires_at},{accessToken:t.access_token,sub,scope:WRITE_SCOPE}))))return fail("expired");
    }catch(e){await db.remove({owner_id:row.owner_id,txn:row.txn,phase:"claim"});throw e;}
  }
  async function lease(a:Actor):Promise<Grant|null>{
    const r=await db.find({owner_id:purpose(c,a.id),session_hash:a.session,phase:"lease"});
    if(!r||!nowExpiry(r))return null;
    const p=unpack(r);
    if(p.scope!==WRITE_SCOPE||typeof p.accessToken!=="string"||!tokenPattern.test(p.accessToken)||typeof p.sub!=="string"||!identityPattern.test(p.sub))return null;
    return {ownerId:a.id,accessToken:p.accessToken,expiresAt:Date.parse(r.expires_at),grantedScopes:[WRITE_SCOPE],txn:r.txn};
  }
  // Disconnecting the main integration also drops the known owner's separate recent write grant.
  const disconnect=(a:Actor)=>db.remove({owner_id:purpose(c,a.id)});
  return {start,returned,finish,lease,disconnect};
}
