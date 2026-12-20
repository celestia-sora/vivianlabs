import "server-only";
import { config as tasksConfig, owner as tasksOwner } from "@/lib/google-tasks/policy";
import { config as workspaceConfig, verifiedOwner as workspaceOwner } from "@/lib/google-workspace-prod/policy";
import type { AuthUser } from "@/lib/auth/server";
import type { Connector } from "./chat-connectors";

export function chatConnectorEligibility(user:AuthUser, request:Request): Connector[] {
  const origin=request.headers.get("origin");
  if ((origin && origin!=="https://vivianlabs.vercel.app") || new URL(request.url).origin!=="https://vivianlabs.vercel.app" ||
      request.headers.get("host")!=="vivianlabs.vercel.app" || request.headers.get("sec-fetch-site")==="cross-site") return [];
  const token=request.headers.get("authorization")?.match(/^Bearer ([^\s]+)$/i)?.[1] ?? "";
  const eligible: Connector[]=[];
  const tasks=tasksConfig();
  if (tasks && tasksOwner(tasks,user,token)) eligible.push("tasks");
  for (const product of ["calendar","gmail"] as const) {
    const config=workspaceConfig(product);
    if (config && workspaceOwner(config,user,token)) eligible.push(product);
  }
  return eligible;
}
