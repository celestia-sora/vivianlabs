import { CallToolResultSchema, JSONRPCRequestSchema, JSONRPCResponseSchema } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import type { Lease } from "./broker.ts";
import { sendArguments, sendMessageSchema, type SendChoice, type SendMessage } from "./gmail-send-review.ts";
import { opaque, tokenString } from "./policy.ts";
import { GMAIL_SEND_SCOPE } from "./services.ts";

const endpoint="https://gmailmcp.googleapis.com/mcp/v1";
const version="2026-07-28";
const maxBytes=65_536;
const label=z.string().min(1).max(160).refine(s=>!/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(s));
const names=z.array(label).min(2).max(8);
const choices=z.looseObject({enum:z.array(z.string().regex(/^[A-Z_]{1,40}$/)).min(2).max(8),enumNames:names,
  type:z.literal("string"),title:label.optional()});
const challenge=z.looseObject({
  resultType:z.literal("input_required"),
  requestState:z.string().min(1).max(4096).refine(s=>Buffer.byteLength(s,"utf8")<=4096),
  inputRequests:z.strictObject({approval_choice:z.looseObject({
    method:z.literal("elicitation/create"),
    params:z.looseObject({mode:z.literal("form"),message:z.string().max(8000),requestedSchema:z.looseObject({
      type:z.literal("object"),required:z.tuple([z.literal("approval_choice")]),
      properties:z.strictObject({approval_choice:choices}),
    })}),
  })}),
});
const stableId=z.string().regex(/^[A-Za-z0-9_-]{1,256}$/);
const delivery=z.object({id:stableId,threadId:stableId});
const errorDetails=z.object({details:z.array(z.object({
  reason:z.string(),domain:z.literal("mcp.googleapis.com"),
})).max(8)});
const metadata={
  "io.modelcontextprotocol/protocolVersion":version,
  "io.modelcontextprotocol/clientInfo":{name:"Vivian",version:"1.0.0"},
  "io.modelcontextprotocol/clientCapabilities":{elicitation:{form:{}}},
} as const;
type Result={stage:"google";requestState:string;allowLabel:string;denyLabel:string;message:string;title?:string} |
  {stage:"sent";messageId:string} | {stage:"denied"|"blocked"|"uncertain"};
type Approval={requestState:string;choice:SendChoice};

async function rpcResult(res:Response,id:string) {
  const type=res.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
  if(!res.body || (type!=="application/json" && type!=="text/event-stream") ||
     Number(res.headers.get("content-length"))>maxBytes)throw Error("Unexpected Gmail response");
  const reader=res.body.getReader(),decoder=new TextDecoder("utf-8",{fatal:true});
  let total=0,buffer="";
  const readRPC=(body:string)=>{
    const wire=JSONRPCResponseSchema.safeParse(JSON.parse(body));
    return wire.success && wire.data.id===id?wire.data:null;
  };
  try{
    for(;;){
      const part=await reader.read();
      if(part.done){
        buffer+=decoder.decode();
        return type==="application/json"?readRPC(buffer):null;
      }
      total+=part.value.byteLength;
      if(total>maxBytes)throw Error("Oversized Gmail response");
      buffer+=decoder.decode(part.value,{stream:true});
      if(type==="text/event-stream"){
        // Handle comments/initial empty stream events, arbitrary byte chunk splits and multiline data.
        for(;;){
          const edge=/\r\n\r\n|\n\n|\r\r/.exec(buffer);
          if(!edge)break;
          const frame=buffer.slice(0,edge.index);buffer=buffer.slice(edge.index+edge[0].length);
          const lines=frame.split(/\r\n|\r|\n/).flatMap(line=>line==="data"?[""]:line.startsWith("data:")?[line.slice(5).replace(/^ /,"")]:[]);
          const raw=lines.join("\n");
          if(!raw.trim())continue;
          const message=readRPC(raw);
          if(message)return message;
        }
      }
    }
  }finally{void reader.cancel().catch(()=>undefined);}
}

function parseReply(raw:unknown,approval?:Approval):Result{
  const c=CallToolResultSchema.safeParse(raw);
  const result=c.success?c.data:null;
  if(!result)return {stage:"uncertain"};
  if(result.resultType==="input_required" && result.isError!==true){
    // The tool hasn't run. Only a single documented Gmail send form is supported.
    const form=challenge.safeParse(raw);
    if(approval || !form.success) return {stage:"blocked"};
    const {message,requestedSchema}=form.data.inputRequests.approval_choice.params;
    const supported=requestedSchema.properties.approval_choice;
    if(supported.enum.length!==supported.enumNames.length || new Set(supported.enum).size!==supported.enum.length ||
       !supported.enum.includes("ALLOW_ONCE") || !supported.enum.includes("DENY_ONCE"))return {stage:"blocked"};
    return {stage:"google",requestState:form.data.requestState,message,title:supported.title,
      allowLabel:supported.enumNames[supported.enum.indexOf("ALLOW_ONCE")],denyLabel:supported.enumNames[supported.enum.indexOf("DENY_ONCE")]};
  }
  if(result.resultType!=="complete")return {stage:"uncertain"};
  if(result.isError===true){
    const parsed=errorDetails.safeParse(result._meta?.["google.com/error"]);
    const reasons=parsed.success?parsed.data.details.map(e=>e.reason):[];
    const content=result.content.length===1 && result.content[0]?.type==="text"?result.content[0].text:null;
    if(reasons.includes("UserDeniedAction") || content==="Action canceled. The user declined the confirmation request.")return {stage:"denied"};
    if(reasons.includes("AdminPolicyBlock") || content==="Action could not be completed. Your administrator has blocked third-party agents from performing this action.")
      return {stage:"blocked"};
    return {stage:"uncertain"};
  }
  if(approval?.choice==="deny-once")return {stage:"uncertain"};
  let item:unknown=result.structuredContent;
  if(item===undefined && result.content.length===1 && result.content[0].type==="text") {
    try{item=JSON.parse(result.content[0].text);}catch{return {stage:"uncertain"};}
  }
  const r=delivery.safeParse(item);
  return r.success?{stage:"sent",messageId:r.data.id}:{stage:"uncertain"};
}
/**
 * The installed MCP SDK 1.x has no 2026-07-28 MRTR client. Reuse its generic request/response
 * and tool result validation, and implement Google's stateless wire fields explicitly.
 * This adapter accepts exactly one send, makes one POST and never resends on transport error.
 */
export async function callGmailSend(lease:Lease,message:SendMessage,approval?:Approval,fetcher:typeof fetch=fetch):Promise<Result>{
  if(lease.product!=="gmail" || lease.grantedScopes.length!==1 || lease.grantedScopes[0]!==GMAIL_SEND_SCOPE ||
     lease.expiresAt<=Date.now()+12_000 || !tokenString(lease.accessToken))return {stage:"blocked"};
  const checked=sendMessageSchema.safeParse(message);
  if(!checked.success || (approval && (!approval.requestState || Buffer.byteLength(approval.requestState,"utf8")>4096 ||
      !["allow-once","deny-once"].includes(approval.choice))))return {stage:"blocked"};
  const id=opaque(), http=JSONRPCRequestSchema.parse({jsonrpc:"2.0",id,method:"tools/call",params:{
    name:"send_message",arguments:sendArguments(checked.data),_meta:metadata,
    ...(approval?{requestState:approval.requestState,inputResponses:{
      approval_choice:{action:"accept",content:{approval_choice:approval.choice==="allow-once"?"ALLOW_ONCE":"DENY_ONCE"}},
    }}:{}),
  }});
  try{
    const res=await fetcher(endpoint,{method:"POST",cache:"no-store",redirect:"error",signal:AbortSignal.timeout(12_000),
      headers:{Authorization:"Bearer "+lease.accessToken,"Content-Type":"application/json",Accept:"application/json, text/event-stream",
        "MCP-Protocol-Version":version,"Accept-Language":"en"},body:JSON.stringify(http)});
    if(res.status===401 || res.status===403){
      void res.body?.cancel().catch(()=>undefined);return {stage:"blocked"};
    }
    // Other non-2xx, timeouts, and unexpected responses are not safe evidence of non-delivery.
    if(!res.ok){void res.body?.cancel().catch(()=>undefined);return {stage:"uncertain"};}
    const wire=await rpcResult(res,id);
    if(!wire)return {stage:"uncertain"};
    if("error" in wire)return wire.error.code===-32021?{stage:"blocked"}:{stage:"uncertain"};
    return parseReply(wire.result,approval);
  }catch{return {stage:"uncertain"};}
}
