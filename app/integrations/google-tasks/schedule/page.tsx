import {notFound} from "next/navigation";
import {config} from "@/lib/google-tasks/policy";
import {writeEnabled,writeMode} from "@/lib/google-tasks/write-auth";
import {ScheduleTasks} from "./schedule";

export const dynamic="force-dynamic";
export const metadata={title:"Google Tasks reminders · Vivian",robots:{index:false,follow:false},referrer:"no-referrer" as const};
export default function GoogleTasksSchedulePage(){
  const c=config();
  if(!c||!writeEnabled())notFound();
  const mode=writeMode(c);
  if(!mode)notFound();
  return <ScheduleTasks personal={mode==="personal"}/>;
}
