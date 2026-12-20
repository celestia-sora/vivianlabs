// Pure preparation only. No OAuth write grant or provider call is wired into the owner rollout.
import { z } from "zod";
import type { Config } from "./policy.ts";

const title=z.string().trim().min(1).max(160).refine((s)=>!/[\u0000\r\n]/.test(s));
const instant=z.iso.datetime();
const personal=z.strictObject({
  kind:z.enum(["calendar-create","calendar-edit"]),title,start:instant,end:instant,
});
const draft=z.strictObject({kind:z.literal("gmail-draft"),to:z.email().max(254),title,body:z.string().trim().min(1).max(5000)});
export type FreshPersonalEvent={
  id:string;version:string;providerCalendar:"primary";organizerSelf:boolean;attendeeCount:number;
  recurring:boolean;isTimed:boolean;confirmed:boolean;
};
export function prepareWrite(c:Pick<Config,"product"|"mayPlanWrites">,input:unknown,target?:FreshPersonalEvent,now=Date.now()) {
  if(!c.mayPlanWrites) return null;
  if(c.product==="gmail") {
    const mail=draft.safeParse(input);
    if(!mail.success||target) return null;
    return {service:"gmail" as const,display:mail.data,tool:"create_draft",
      exactArgs:{to:[mail.data.to],subject:mail.data.title,body:mail.data.body,includeSignature:false}};
  }
  const event=personal.safeParse(input);
  if(!event.success) return null;
  const {kind,title:summary,start,end}=event.data;
  const begin=Date.parse(start),finish=Date.parse(end);
  if(begin<=now || finish<=begin || finish-begin>86_400_000 || begin>now+366*86_400_000) return null;
  const base={calendarId:"primary",summary,startTime:start,endTime:end,allDay:false,notificationLevel:"NONE"};
  if(kind==="calendar-create") {
    if(target) return null;
    return {service:"calendar" as const,display:event.data,tool:"create_event",exactArgs:{...base,visibility:"private",addGoogleMeetUrl:false}};
  }
  if(!target||target.providerCalendar!=="primary"||!target.organizerSelf||target.attendeeCount!==0||
     target.recurring||!target.isTimed||!target.confirmed||!/^[A-Za-z0-9_.@-]{1,256}$/.test(target.id)||
     !target.version||target.version.length>128) return null;
  return {service:"calendar" as const,display:{...event.data,eventId:target.id},expectedProviderVersion:target.version,
    tool:"update_event",exactArgs:{...base,eventId:target.id}};
}
