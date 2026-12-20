export const ORIGIN = "https://vivianlabs.vercel.app";
export const API = "/api/google/workspace";
export const SERVICES = {
  calendar: { name:"Google Calendar", page:"/integrations/workspace/calendar", scope:"https://www.googleapis.com/auth/calendar.events.readonly",
    writeScopes:["https://www.googleapis.com/auth/calendar.events"],
    endpoint:"https://calendarmcp.googleapis.com/mcp/v1self" },
  gmail: { name:"Gmail", page:"/integrations/workspace/gmail", scope:"https://www.googleapis.com/auth/gmail.messages.readonly",
    writeScopes:["https://www.googleapis.com/auth/gmail.drafts"],
    endpoint:"https://gmailmcp.googleapis.com/mcp/v1self" },
} as const;
export const GMAIL_SEND_SCOPE = "https://www.googleapis.com/auth/gmail.send";
export type Product = keyof typeof SERVICES;
export function productType(value: unknown): value is Product {
  return typeof value==="string" && Object.hasOwn(SERVICES,value);
}
export const callback = (product:Product) => ORIGIN+API+"/"+product+"/callback";
