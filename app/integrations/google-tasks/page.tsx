import { notFound } from "next/navigation";
import { config } from "@/lib/google-tasks/policy";
import {writeEnabled,writeMode} from "@/lib/google-tasks/write-auth";
import Tasks from "./tasks";
export const dynamic="force-dynamic";
export const metadata={title:"Google Tasks · Vivian",robots:{index:false,follow:false},referrer:"no-referrer" as const};
export default function TasksPage() { const options=config(); if(!options) notFound(); return <Tasks personalMode={options.personalMode} scheduleAvailable={writeEnabled()&&!!writeMode(options)}/>; }
