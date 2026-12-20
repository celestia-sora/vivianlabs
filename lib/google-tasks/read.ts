import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { z } from "zod";
type Task = { id: string; title: string; status: "open"; dueDate?: string };
export { SCOPE } from "./policy.ts";
type ProjectedTask = Task & { scheduledDate?: string; scheduledTime?: string; timeZone?: string };

export const GOOGLE_TASKS_SELF_ENDPOINT = "https://tasksmcp.googleapis.com/mcp/v1self";
import { SCOPE } from "./policy.ts";

// Future server-only connection broker contract. It must supply these fields from the
// verified Vivian session and its own per-user vault, never from a browser or model.
type TasksReadLease = {
  ownerId: string; accessToken: string; expiresAt: number; grantedScopes: readonly string[];
};
const resultSchema = z.object({
  tasks: z.array(z.object({
    id: z.string().min(1).max(150),
    title: z.string().max(1024).optional(),
    completed: z.boolean().optional(),
    deleted: z.boolean().optional(),
    deadlineDate: z.iso.date().optional(),
    scheduledDate: z.iso.date().optional(),
    scheduledTime: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d$/).optional(),
    timeZone: z.string().regex(/^[A-Za-z0-9_+\/-]{1,80}$/).optional(),
  })).max(5).default([]),
  nextPageToken: z.string().max(2048).optional(),
});
export type RemoteResult =
  | { ok: true; tasks: ProjectedTask[]; moreAvailable: boolean; source: "untrusted-task-data" }
  | { ok: false; reason: "not-connected" | "reconnect" | "unavailable" };

export async function readAuthorizedDefaultTasks(
  verifiedVivianUserId: string, lease: TasksReadLease | null, fetcher: typeof fetch = fetch,
): Promise<RemoteResult> {
  if (!verifiedVivianUserId || !lease || lease.ownerId !== verifiedVivianUserId) {
    return { ok: false, reason: "not-connected" };
  }
  if (!Number.isFinite(lease.expiresAt) || lease.expiresAt < Date.now() + 5_000 ||
      lease.grantedScopes.length !== 1 || lease.grantedScopes[0] !== SCOPE ||
      !/^[A-Za-z0-9._~+/=-]{8,4096}$/.test(lease.accessToken)) {
    return { ok: false, reason: "reconnect" };
  }

  const deadline = AbortSignal.timeout(8_000);
  let authRejected = false;
  const client = new Client({ name: "vivian-google-tasks-read-only", version: "0.0.1" });
  const transport = new StreamableHTTPClientTransport(new URL(GOOGLE_TASKS_SELF_ENDPOINT), {
    requestInit: { headers: { Authorization: "Bearer " + lease.accessToken }, redirect: "error" },
    fetch: async (input, options) => {
      // Hard egress pinning: never forward credentials to discovery or a redirect.
      const url = typeof input === "string" ? input : input.href;
      if (url !== GOOGLE_TASKS_SELF_ENDPOINT) throw new Error("Unknown MCP endpoint");
      const signal = options?.signal ? AbortSignal.any([options.signal, deadline]) : deadline;
      const response = await fetcher(input, { ...options, signal, redirect: "error", cache: "no-store" });
      authRejected ||= response.status === 401 || response.status === 403;
      return response;
    },
  });
  try {
    await client.connect(transport, { timeout: 3_500 });
    const reply = await client.callTool({
      name: "list_tasks",
      arguments: { pageSize: 5, filter: { taskListId: "~default", state: "UNCOMPLETED", includeDeleted: false } },
    }, undefined, { timeout: 4_500, resetTimeoutOnProgress: false, signal: deadline });
    if (reply.isError) return { ok: false, reason: authRejected ? "reconnect" : "unavailable" };
    let projectionCandidate = reply.structuredContent;
    if (projectionCandidate === undefined && Array.isArray(reply.content) && reply.content.length === 1) {
      const item = reply.content[0];
      // MCP servers can use a single JSON text item for compatibility with older clients.
      if (item?.type === "text" && typeof item.text === "string" && item.text.length <= 65_536) projectionCandidate = JSON.parse(item.text);
    }
    const data = resultSchema.safeParse(projectionCandidate);
    if (!data.success) return { ok: false, reason: "unavailable" };
    const tasks: ProjectedTask[] = data.data.tasks.filter((task) => !task.deleted && !task.completed).map((task) => ({
      id: task.id, title: task.title?.trim().slice(0, 200) || "(Untitled)", status: "open",
      ...(task.deadlineDate ? { dueDate: task.deadlineDate } : {}),
      ...(task.scheduledDate ? { scheduledDate: task.scheduledDate } : {}),
      ...(task.scheduledTime ? { scheduledTime: task.scheduledTime } : {}),
      ...(task.timeZone ? { timeZone: task.timeZone } : {}),
    }));
    return { ok: true, tasks, source: "untrusted-task-data", moreAvailable: Boolean(data.data.nextPageToken) };
  } catch {
    return { ok: false, reason: authRejected ? "reconnect" : "unavailable" };
  } finally {
    await client.close().catch(() => undefined);
  }
}
