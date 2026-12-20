import { z } from "zod";
import { TOKEN, USERINFO, box, digest, duration, exactGrant, grantScopes, opaque, tokenString, unbox, validOpaque,
  type Actor, type Config,
} from "./policy.ts";
import { SERVICES, callback, type Product } from "./services.ts";

type Phase = "pending"|"returned"|"claim"|"lease"|"refreshing";
export type Row={owner_id:string;flow:string;version:string;state_hash:string|null;browser_hash:string|null;session_hash:string|null;
  phase:Phase;deadline:number|null;sealed:string};
type Filter=Partial<Pick<Row,"owner_id"|"flow"|"version"|"state_hash"|"browser_hash"|"session_hash"|"phase">>;
export type Store={ putInitial(row:Row):Promise<void>; find(filter:Filter):Promise<Row|null>;
  swap(prev:Row,next:Row):Promise<boolean>; remove(filter:Filter):Promise<void> };
export type Lease={ product:Product; ownerId:string; accessToken:string; expiresAt:number; flow:string;version:string; grantedScopes:readonly string[]; providerSubjectHash:string };
type Code="provider"|"expired"|"account"|"scope"|"reconnect"|"busy"|"offline-required"|"unavailable";
export class WorkspaceFailure extends Error { code:Code; constructor(code:Code){super(code);this.code=code;} }
const reject=(code:Code):never=>{throw new WorkspaceFailure(code);};
const pending=z.strictObject({verifier:z.string().refine(validOpaque)});
const returned=z.strictObject({verifier:z.string().refine(validOpaque),code:z.string().regex(/^[\x21-\x7e]{1,2048}$/)});
const stored=z.strictObject({access:z.string().refine(tokenString),refresh:z.string().refine(tokenString),sub:z.string().regex(/^[\x21-\x7e]{1,255}$/),
  accessUntil:z.number().int().positive(),refreshUntil:z.number().int().positive().nullable()});
type Stored=z.infer<typeof stored>;
const TX=10*60_000;
const LOCK_MS=22_000;
const EARLY_MS=45_000;
const PERSONAL_GRANT_MS=90*24*60*60_000;
const tokenResponse=z.looseObject({
  access_token:z.string().refine(tokenString),token_type:z.string().regex(/^bearer$/i),expires_in:z.number().refine(duration),
  refresh_token:z.string().refine(tokenString).optional(),refresh_token_expires_in:z.number().refine(duration).optional(),scope:z.string().max(1024).optional(),
});
const identity=z.object({sub:z.string().regex(/^[\x21-\x7e]{1,255}$/),email:z.string().max(254),email_verified:z.literal(true)});

export function makeBroker(c:Config,db:Store,fetcher:typeof fetch=fetch,now:()=>number=Date.now){
  const scope=SERVICES[c.product].scope;
  const scopes=grantScopes(c);
  const cb=callback(c.product);
  const context=(r:Row)=>JSON.stringify([c.grant==="read"?"vivian-workspace-v1":"vivian-workspace-"+c.grant+"-v1",c.product,c.mode,cb,c.clientId,c.email,c.grant==="read"?scope:scopes,r.owner_id,r.flow,r.version,
    r.state_hash,r.browser_hash,r.session_hash,r.phase,r.deadline]);
  const seal=(r:Row,plain:unknown):Row=>({...r,sealed:box(c.key,context(r),plain)});
  const open=(r:Row)=>unbox(c.key,context(r),r.sealed);
  const cas=(r:Row)=>({owner_id:r.owner_id,flow:r.flow,version:r.version,phase:r.phase});
  const options=()=>({redirect:"error",cache:"no-store",signal:AbortSignal.timeout(7_000)} as const);
  const requestToken=(body:Record<string,string>)=>fetcher(TOKEN,{...options(),method:"POST",body:new URLSearchParams({
    client_id:c.clientId,client_secret:c.secret,...body,
  })});
  async function verify(access:string,expected?:string) {
    const raw=await fetcher(USERINFO,{...options(),headers:{Authorization:"Bearer "+access}});
    if(!raw.ok) return reject(raw.status===401 || raw.status===403?"account":"unavailable");
    const id=identity.safeParse(await raw.json());
    if(!id.success || id.data.email.toLowerCase()!==c.email || (expected && id.data.sub!==expected)) return reject("account");
    return id.data.sub;
  }
  function info(r:Row,s:Stored):Lease {
    return {product:c.product,ownerId:r.owner_id,accessToken:s.access,expiresAt:s.accessUntil,flow:r.flow,version:r.version,grantedScopes:scopes,providerSubjectHash:digest(s.sub)};
  }
  async function start(a:Actor) {
    const binder=opaque(),state=opaque(),verifier=opaque(),flow=opaque();
    await db.putInitial(seal({owner_id:a.id,flow,version:opaque(),state_hash:digest(state),browser_hash:digest(binder),session_hash:a.session,
      phase:"pending",deadline:now()+TX,sealed:""}, {verifier}));
    const url=new URL("https://accounts.google.com/o/oauth2/v2/auth");
    url.search=new URLSearchParams({
      client_id:c.clientId,redirect_uri:cb,response_type:"code",scope:["openid","email",...scopes].join(" "),
      access_type:"offline",include_granted_scopes:"false",code_challenge:digest(verifier),code_challenge_method:"S256",
      state,login_hint:c.email,prompt:"select_account consent",
    }).toString();
    return {binder,url:url.href};
  }
  async function returnedFromGoogle(query:URLSearchParams,binder:string) {
    const state=query.get("state");
    if(!validOpaque(state)||!validOpaque(binder)||query.getAll("state").length!==1) return false;
    const row=await db.find({state_hash:digest(state),browser_hash:digest(binder),phase:"pending"});
    if(!row || row.deadline===null || row.deadline<=now()) return false;
    const verifier=pending.safeParse(open(row));
    if(!verifier.success) return false;
    const payload=returned.safeParse({verifier:verifier.data.verifier,code:query.get("code")});
    if(query.has("error") || query.getAll("code").length!==1 || !payload.success) {
      await db.remove(cas(row));return false;
    }
    return db.swap(row,seal({...row,version:opaque(),phase:"returned"},payload.data));
  }
  async function finish(a:Actor,binder:string) {
    if(!validOpaque(binder)) return reject("expired");
    const row=await db.find({owner_id:a.id,session_hash:a.session,browser_hash:digest(binder),phase:"returned"});
    if(!row || row.deadline===null || row.deadline<=now()) return reject("expired");
    const p=returned.safeParse(open(row));
    if(!p.success) return reject("expired");
    const claim=seal({...row,version:opaque(),phase:"claim"},{claimed:true});
    if(!(await db.swap(row,claim))) return reject("expired");
    try{
      const raw=await requestToken({grant_type:"authorization_code",code:p.data.code,code_verifier:p.data.verifier,redirect_uri:cb});
      if(!raw.ok) return reject("provider");
      const issuedAt=now();
      const token=tokenResponse.safeParse(await raw.json());
      if(!token.success) return reject("provider");
      const t=token.data;
      if(!exactGrant(c.product,t.scope,scopes)) return reject("scope");
      if(!t.refresh_token) return reject("offline-required");
      const sub=await verify(t.access_token);
      if(row.deadline<=now()) return reject("expired");
      const providerUntil=t.refresh_token_expires_in ? issuedAt+t.refresh_token_expires_in*1000 : null;
      const refreshUntil=c.mode==="personal" ? Math.min(issuedAt+PERSONAL_GRANT_MS,providerUntil??Infinity) : providerUntil;
      const candidate={access:t.access_token,refresh:t.refresh_token,sub,accessUntil:issuedAt+t.expires_in*1000-5000,
        refreshUntil};
      if(!(await db.swap(claim,seal({...claim,phase:"lease",version:opaque(),state_hash:null,browser_hash:null,session_hash:null,
        deadline:null},candidate)))) return reject("expired");
    }catch(e){await db.remove(cas(claim));throw e;}
  }
  async function leaseRow(a:Actor) {
    const r=await db.find({owner_id:a.id});
    if(!r || !["lease","refreshing"].includes(r.phase)) return null;
    const value=stored.safeParse(open(r));
    if(!value.success || (value.data.refreshUntil!==null && value.data.refreshUntil<=now())) {
      await db.remove(cas(r));return null;
    }
    return {r,s:value.data};
  }
  async function status(a:Actor){return (await leaseRow(a))!==null;}
  async function lease(a:Actor):Promise<Lease|null> {
    const current=await leaseRow(a);
    if(!current) return null;
    const {r,s}=current;
    if(r.phase==="lease" && s.accessUntil>now()+EARLY_MS) return info(r,s);
    if(r.phase==="refreshing" && (r.deadline ?? Infinity)>now()) return reject("busy");
    const refreshLock=seal({...r,phase:"refreshing",version:opaque(),deadline:now()+LOCK_MS},s);
    if(!(await db.swap(r,refreshLock))) return reject("busy");
    const restore=(value:Stored)=>db.swap(refreshLock,seal({...refreshLock,version:opaque(),phase:"lease",deadline:null},value));
    let retryValue=s;
    try{
      const raw=await requestToken({grant_type:"refresh_token",refresh_token:s.refresh});
      if(!raw.ok){
        const json=await raw.json().catch(()=>null) as {error?:string}|null;
        if(json?.error==="invalid_grant") return reject("reconnect");
        return reject("unavailable");
      }
      const issuedAt=now();
      const token=tokenResponse.safeParse(await raw.json());
      if(!token.success) return reject("unavailable");
      const t=token.data;
      // If omitted on refresh, the original exact verified grant still applies.
      if(t.scope!==undefined && !exactGrant(c.product,t.scope,scopes)) return reject("scope");
      const reported=t.refresh_token_expires_in ? issuedAt+t.refresh_token_expires_in*1000 : null;
      const refreshUntil=s.refreshUntil===null ? reported : reported===null ? s.refreshUntil : Math.min(s.refreshUntil,reported);
      // If the provider rotates the refresh credential, preserve it for a safe retry after a temporary
      // UserInfo outage, but never publish an unverified access token.
      retryValue={...s,refresh:t.refresh_token ?? s.refresh,refreshUntil};
      await verify(t.access_token,s.sub);
      const next:Stored={...retryValue,access:t.access_token,accessUntil:issuedAt+t.expires_in*1000-5000};
      const nextRow=seal({...refreshLock,phase:"lease",deadline:null,version:opaque()},next);
      if(!(await db.swap(refreshLock,nextRow))) return reject("reconnect");
      return info(nextRow,next);
    }catch(e){
      const code=e instanceof WorkspaceFailure ? e.code : "unavailable";
      if(code==="reconnect" || code==="scope" || code==="account") await db.remove(cas(refreshLock));
      else await restore(retryValue);
      return reject(code);
    }
  }
  const isCurrent=async(a:Actor,flow:string)=>!!(await db.find({owner_id:a.id,flow,phase:"lease"})) ||
    !!(await db.find({owner_id:a.id,flow,phase:"refreshing"}));
  const invalidate=(a:Actor,value:Lease)=>db.remove({owner_id:a.id,flow:value.flow,version:value.version,phase:"lease"});
  return {start,returnedFromGoogle,finish,status,lease,isCurrent,invalidate,disconnect:(a:Actor)=>db.remove({owner_id:a.id})};
}
