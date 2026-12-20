import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
export const ORIGIN = "https://vivianlabs.vercel.app";
export const PAGE = "/integrations/google-tasks";
export const CALLBACK = ORIGIN + "/api/google/tasks/callback";
export const COOKIE = "__Host-vivian-tasks-bind";
export const SCOPE = "https://www.googleapis.com/auth/tasks.readonly";
export const SCOPES = ["openid","email",SCOPE] as const;
export const opaque = () => randomBytes(32).toString("base64url");
export const hash = (str: string) => createHash("sha256").update(str).digest("base64url");
export type Config = { email: string; clientId: string; secret: string; key: Buffer; personalMode: boolean };
export function config(env: Record<string,string|undefined> = process.env): Config | null {
  if (env.NODE_ENV !== "production" || env.VERCEL_ENV !== "production" || env.VIVIAN_TASKS_PROD_ENABLED !== "1" ||
      env.DEV_BYPASS_LOGIN === "true" || env.NEXT_PUBLIC_DEV_BYPASS_LOGIN === "true") return null;
  const email = env.VIVIAN_TASKS_OWNER_EMAIL?.trim().toLowerCase() ?? "";
  const personalMode = env.VIVIAN_TASKS_OAUTH_PERSONAL_MODE === "1";
  const clientId = (personalMode ? env.VIVIAN_TASKS_PERSONAL_CLIENT_ID : env.VIVIAN_TASKS_OAUTH_CLIENT_ID) ?? "";
  const secret = (personalMode ? env.VIVIAN_TASKS_PERSONAL_CLIENT_SECRET : env.VIVIAN_TASKS_OAUTH_CLIENT_SECRET) ?? "";
  if (personalMode && clientId === env.VIVIAN_TASKS_OAUTH_CLIENT_ID) return null;
  const key64 = env.VIVIAN_TASKS_VAULT_KEY ?? "";
  if (!/^[A-Za-z0-9_-]{5,128}\.apps\.googleusercontent\.com$/.test(clientId) || !/^[\x21-\x7e]{10,512}$/.test(secret) ||
      email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !/^[A-Za-z0-9+/]{43}=$/.test(key64)) return null;
  const key = Buffer.from(key64,"base64");
  if (key.length !== 32 || key.toString("base64") !== key64) return null;
  return {email,clientId,secret,key,personalMode};
}
export type Actor = { id: string; session: string };
type User = { id: string; email?: string|null; email_confirmed_at?: string|null; is_anonymous?: boolean };
export function owner(c: Config, user: User, token: string): Actor | null {
  if (!user.id || user.id === "dev-local-preview" || user.is_anonymous || !user.email_confirmed_at ||
      user.email?.trim().toLowerCase() !== c.email || !token || token === "dev-bypass") return null;
  return { id: user.id, session: hash(token) };
}
export function safeRequest(req: Request, callback = false): boolean {
  if (new URL(req.url).origin !== ORIGIN || req.headers.get("host") !== new URL(ORIGIN).host) return false;
  const origin = req.headers.get("origin");
  const site = req.headers.get("sec-fetch-site");
  if (callback) return req.method === "GET" && (!req.headers.has("sec-fetch-mode") || req.headers.get("sec-fetch-mode") === "navigate");
  return req.method === "POST" && origin === ORIGIN && (!site || site === "same-origin");
}
export function cookie(req: Request): string {
  const items = (req.headers.get("cookie") ?? "").split(";").map(x=>x.trim()).filter(x=>x.startsWith(COOKIE+"="));
  const value = items.length === 1 ? items[0].slice(COOKIE.length+1) : "";
  return /^[\w-]{43}$/.test(value) ? value : "";
}
export function exactGrant(scope: unknown): boolean {
  if (typeof scope !== "string" || scope.length > 512) return false;
  const values = new Set(scope.trim().split(/\s+/).map(x => x === "https://www.googleapis.com/auth/userinfo.email" ? "email" : x));
  return values.size === 3 && SCOPES.every(x=>values.has(x));
}
export function seal(c: Config, context: string, value: string): string {
  const iv = randomBytes(12), cipher = createCipheriv("aes-256-gcm",c.key,iv);
  cipher.setAAD(Buffer.from(context));
  const data = Buffer.concat([cipher.update(value,"utf8"),cipher.final()]);
  return [iv,cipher.getAuthTag(),data].map(x=>x.toString("base64url")).join(".");
}
export function open(c: Config, context: string, value: string): string {
  const [iv,tag,data] = value.split(".").map(x=>Buffer.from(x,"base64url"));
  if (iv?.length !== 12 || tag?.length !== 16 || !data) throw new Error("invalid store");
  const cipher = createDecipheriv("aes-256-gcm",c.key,iv);
  cipher.setAAD(Buffer.from(context)); cipher.setAuthTag(tag);
  return Buffer.concat([cipher.update(data),cipher.final()]).toString("utf8");
}
