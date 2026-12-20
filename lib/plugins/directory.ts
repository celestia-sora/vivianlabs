export const PLUGINS_PATH="/integrations/plugins";
export const SETTINGS_PATH="/setting";

export const GOOGLE_MCP_TOOLS = {
  tasks:{name:"Google Tasks",href:"/integrations/google-tasks",status:"/api/google/tasks/status",permissions:[
    {id:"tasksSchedule",href:"/integrations/google-tasks/schedule",status:"/api/google/tasks/write/status"},
  ]},
  calendar:{name:"Google Calendar",href:"/integrations/workspace/calendar",status:"/api/google/workspace/calendar/status",permissions:[
    {id:"calendarEdit",href:"/integrations/workspace/calendar#calendar-write",status:"/api/google/workspace/calendar/write-status"},
  ]},
  gmail:{name:"Gmail",href:"/integrations/workspace/gmail",status:"/api/google/workspace/gmail/status",permissions:[
    {id:"gmailDraft",href:"/integrations/workspace/gmail#gmail-write",status:"/api/google/workspace/gmail/write-status"},
    {id:"gmailSend",href:"/integrations/workspace/gmail#gmail-send",status:"/api/google/workspace/gmail/send-status"},
  ]},
} as const;
type Providers=typeof GOOGLE_MCP_TOOLS;
export type ToolId=keyof Providers;
type PermissionId=Providers[ToolId]["permissions"][number]["id"];
type StatusPath=Providers[ToolId]["status"]|Providers[ToolId]["permissions"][number]["status"];
export type Connection="connected"|"not-connected";
type Probe={kind:"visible";state:Connection}|{kind:"hidden"|"sign-in"|"error"};
export type DirectoryTool={id:ToolId;state:Connection;permissions:{id:PermissionId;state:Connection}[]};
export type DirectorySnapshot={kind:"ready"|"empty"|"sign-in"|"error";tools:DirectoryTool[];partial:boolean};

const empty=(kind:DirectorySnapshot["kind"]):DirectorySnapshot=>({kind,tools:[],partial:false});
const toolIds=Object.keys(GOOGLE_MCP_TOOLS) as ToolId[];

/** Status-only discovery. Never connect, list provider content, or start an OAuth action here. */
export async function loadPluginDirectory(token:string|null,fetcher:typeof fetch=fetch,signal?:AbortSignal):Promise<DirectorySnapshot> {
  if(!token)return empty("sign-in");
  const time=AbortSignal.timeout(8_000);
  const deadline=signal?AbortSignal.any([signal,time]):time;
  async function probe(url:StatusPath):Promise<Probe>{
    try{
      const response=await fetcher(url,{method:"POST",cache:"no-store",redirect:"error",signal:deadline,
        headers:{Authorization:"Bearer "+token}});
      if(response.status===404 || response.status===403)return {kind:"hidden"};
      if(response.status===401)return {kind:"sign-in"};
      if(!response.ok)return {kind:"error"};
      const body:unknown=await response.json();
      if(!body || typeof body!=="object" || !("connected" in body) || typeof body.connected!=="boolean")return {kind:"error"};
      return {kind:"visible",state:body.connected?"connected":"not-connected"};
    }catch{return {kind:"error"};}
  }
  const groups=await Promise.all(toolIds.map(async (id):Promise<{tool?:DirectoryTool;signIn?:boolean;error?:boolean}>=>{
    const base=await probe(GOOGLE_MCP_TOOLS[id].status);
    if(base.kind!=="visible")return {signIn:base.kind==="sign-in",error:base.kind==="error"};
    // Independent providers run concurrently. Defer each optional permission lookup until
    // the existing authenticated endpoint proves this provider is available to this user.
    const grants=await Promise.all(GOOGLE_MCP_TOOLS[id].permissions.map(async ({id,status})=>({id,...await probe(status)})));
    return {tool:{id,state:base.state,permissions:grants.flatMap(grant=>grant.kind==="visible"?[{id:grant.id,state:grant.state}]:[])},
      signIn:grants.some(p=>p.kind==="sign-in"),error:grants.some(p=>p.kind==="error")};
  }));
  if(groups.some(r=>r.signIn))return empty("sign-in");
  const tools=groups.flatMap(r=>r.tool?[r.tool]:[]);
  const partial=groups.some(r=>r.error);
  return tools.length?{kind:"ready",tools,partial}:empty(partial?"error":"empty");
}
