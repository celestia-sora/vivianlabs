import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { GMAIL_SEND_SCOPE, ORIGIN, SERVICES, type Product } from "./services.ts";

export const TOKEN="https://oauth2.googleapis.com/token";
export const USERINFO="https://openidconnect.googleapis.com/v1/userinfo";
export const digest=(value:string)=>createHash("sha256").update(value).digest("base64url");
export const opaque=()=>randomBytes(32).toString("base64url");
export const validOpaque=(value:unknown):value is string=>typeof value==="string" && /^[A-Za-z0-9_-]{43}$/.test(value);
export const tokenString=(value:unknown):value is string=>typeof value==="string" && /^[A-Za-z0-9._~+/=-]{8,4096}$/.test(value);
export const duration=(value:unknown):value is number=>typeof value==="number" && Number.isSafeInteger(value) && value >= 30 && value <= 315_576_000;
const emailPattern=/^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const ownerIdPattern=/^[A-Za-z0-9_-]{1,128}$/;

export type OAuthMode="testing"|"personal";
export type GrantKind="read"|"write"|"send";
export type Config={product:Product;mode:OAuthMode;grant:GrantKind;email:string;clientId:string;secret:string;key:Buffer;mayPlanWrites:boolean};
export type Actor={id:string;session:string};
type User = { id:string; email?:string|null; email_confirmed_at?:string|null; is_anonymous?:boolean };
const prefix=(product:Product)=>"VIVIAN_GOOGLE_"+product.toUpperCase()+"_";
export function config(product:Product,env:Record<string,string|undefined>=process.env): Config|null {
  const here=prefix(product);
  const other=prefix(product==="gmail"?"calendar":"gmail");
  if(env.NODE_ENV!=="production" || env.VERCEL_ENV!=="production" || env[here+"OWNER_ENABLED"]!=="1" ||
     env.DEV_BYPASS_LOGIN==="true" || env.NEXT_PUBLIC_DEV_BYPASS_LOGIN==="true") return null;
  const email=env[here+"OWNER_EMAIL"]?.trim().toLowerCase() ?? "";
  const personal=env[here+"PERSONAL_MODE"]==="1";
  const mode=personal?"personal":"testing";
  const selected=here+(personal?"PERSONAL_":"");
  const fallback=here+(personal?"":"PERSONAL_");
  const clientId=env[selected+"CLIENT_ID"] ?? "";
  const secret=env[selected+"CLIENT_SECRET"] ?? "";
  const value=env[here+"VAULT_KEY"] ?? "";
  const foreignIds=[env[other+"CLIENT_ID"],env[other+"PERSONAL_CLIENT_ID"],env[fallback+"CLIENT_ID"],
    env.VIVIAN_TASKS_OAUTH_CLIENT_ID,env.VIVIAN_TASKS_OAUTH_PERSONAL_CLIENT_ID];
  const foreignSecrets=[env[other+"CLIENT_SECRET"],env[other+"PERSONAL_CLIENT_SECRET"],env[fallback+"CLIENT_SECRET"],
    env.VIVIAN_TASKS_OAUTH_CLIENT_SECRET,env.VIVIAN_TASKS_OAUTH_PERSONAL_CLIENT_SECRET];
  if(!/^[A-Za-z0-9_-]{5,128}\.apps\.googleusercontent\.com$/.test(clientId) || !/^[\x21-\x7e]{10,512}$/.test(secret) ||
     email.length>254 || !emailPattern.test(email) || !/^[A-Za-z0-9+/]{43}=$/.test(value) ||
     foreignIds.includes(clientId) || foreignSecrets.includes(secret) || value===env[other+"VAULT_KEY"] || value===env.VIVIAN_TASKS_VAULT_KEY) return null;
  const key=Buffer.from(value,"base64");
  if(key.length!==32 || key.toString("base64")!==value) return null;
  return {product,mode,grant:"read",email,clientId,secret,key,mayPlanWrites:env[here+"WRITES_ENABLED"]==="1"};
}
export function verifiedOwner(c:Config,user:User,sessionToken:string):Actor|null {
  if(!ownerIdPattern.test(user.id) || user.id==="dev-local-preview" || user.is_anonymous ||
     !user.email_confirmed_at || !Number.isFinite(Date.parse(user.email_confirmed_at)) ||
     user.email?.trim().toLowerCase()!==c.email || !sessionToken || sessionToken==="dev-bypass") return null;
  return {id:user.id,session:digest(sessionToken)};
}
export const cookieName = (product:Product,grant:GrantKind="read") => "__Host-vivian-google-"+product+(grant==="read"?"":"-"+grant);
export function readCookie(headers:Headers,product:Product,grant:GrantKind="read") {
  const name=cookieName(product,grant)+"=";
  const parts=(headers.get("cookie") ?? "").split(";").map((s)=>s.trim()).filter((s)=>s.startsWith(name));
  if(parts.length!==1) return "";
  const value=parts[0].slice(name.length);
  return validOpaque(value)?value:"";
}
export function sameHost(req:Request,callbackRequest=false) {
  if(new URL(req.url).origin!==ORIGIN || req.headers.get("host")!==new URL(ORIGIN).host) return false;
  const origin=req.headers.get("origin"), site=req.headers.get("sec-fetch-site"), mode=req.headers.get("sec-fetch-mode");
  if(callbackRequest) return req.method==="GET" && (!origin || origin===ORIGIN) && (!mode || mode==="navigate");
  return req.method==="POST" && origin===ORIGIN && (!site || site==="same-origin");
}
export function writeConfig(c:Config,env:Record<string,string|undefined>=process.env):Config|null {
  return c.mayPlanWrites && env.VIVIAN_GOOGLE_WORKSPACE_WRITES_ENABLED==="1" ? {...c,grant:"write"} : null;
}
export function gmailSendConfig(c:Config,env:Record<string,string|undefined>=process.env):Config|null {
  return c.product==="gmail" && env.VIVIAN_GOOGLE_WORKSPACE_WRITES_ENABLED==="1" &&
    env.VIVIAN_GOOGLE_GMAIL_SEND_ENABLED==="1" ? {...c,grant:"send"} : null;
}
export function grantScopes(c:Pick<Config,"product"|"grant">):readonly string[] {
  if(c.grant==="send") {
    if(c.product!=="gmail") throw Error("invalid Google grant");
    return [GMAIL_SEND_SCOPE];
  }
  return c.grant==="write" ? SERVICES[c.product].writeScopes : [SERVICES[c.product].scope];
}
export function exactGrant(product:Product,input:unknown,provider:readonly string[]=[SERVICES[product].scope]) {
  if(typeof input!=="string" || input.length>1024) return false;
  const expected=["openid","email",...provider];
  const seen=new Set(input.trim().split(/\s+/).map((s)=>s==="https://www.googleapis.com/auth/userinfo.email"?"email":s));
  return seen.size===expected.length && expected.every((s)=>seen.has(s));
}
export function box(key:Buffer,context:string,payload:unknown) {
  const iv=randomBytes(12), cipher=createCipheriv("aes-256-gcm",key,iv);
  cipher.setAAD(Buffer.from(context));
  const cipherText=Buffer.concat([cipher.update(JSON.stringify(payload),"utf8"),cipher.final()]);
  return [iv,cipher.getAuthTag(),cipherText].map((bytes)=>bytes.toString("base64url")).join(".");
}
export function unbox(key:Buffer,context:string,payload:string):unknown {
  if(!payload || payload.length>32_768) throw Error("vault");
  const parts=payload.split(".");
  if(parts.length!==3 || parts.some((p)=>!/^[A-Za-z0-9_-]+$/.test(p))) throw Error("vault");
  const [iv,tag,data]=parts.map((p)=>Buffer.from(p,"base64url"));
  if(iv.length!==12 || tag.length!==16) throw Error("vault");
  const cipher=createDecipheriv("aes-256-gcm",key,iv);
  cipher.setAAD(Buffer.from(context));cipher.setAuthTag(tag);
  return JSON.parse(Buffer.concat([cipher.update(data),cipher.final()]).toString("utf8")) as unknown;
}
