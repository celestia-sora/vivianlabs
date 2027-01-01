"use client";

import { ChoiceSelect } from "@/app/components/choice-select";

import { useState, type FormEvent } from "react";
import { useVivianLocale } from "@/lib/i18n/client";
import styles from "../schedule.module.css";
import { getAuthToken } from "@/lib/auth/fetch";

export type Row = { id:string; title:string; scheduledDate?:string; scheduledTime?:string; timeZone?:string; deadlineDate?:string };
type Ready = { confirmation:string; operation:"create"|"reschedule"; title:string; scheduledDate:string; scheduledTime:string; timeZone:string; before?:Row };
type Outcome = { ok:true; data:Ready|Row; account?:string } | { ok:false; code:string };
const base="/api/google/tasks/write/";
const wording = {
  title:["α╕òα╕▒α╣ëα╕çα╣Çα╕òα╕╖α╕¡α╕Öα╣âα╕Ö Google Tasks","Set a Google Tasks reminder"],
  new:["α╕¬α╕úα╣ëα╕▓α╕çα╕çα╕▓α╕Öα╣âα╕½α╕íα╣ê","Create a new task"],
  task:["α╣Çα╕Ñα╕╖α╕¡α╕üα╕çα╕▓α╕Ö","Task"],
  taskTitle:["α╕èα╕╖α╣êα╕¡α╕çα╕▓α╕Öα╣âα╕½α╕íα╣ê","New task title"],
  time:["α╕ºα╕▒α╕Öα╣üα╕Ñα╕░α╣Çα╕ºα╕Ñα╕▓α╣Çα╕òα╕╖α╕¡α╕Ö","Reminder date and time"],
  tz:["α╣Çα╕éα╕òα╣Çα╕ºα╕Ñα╕▓","Time zone"],
  review:["α╕öα╕╣α╕úα╕▓α╕óα╕Ñα╕░α╣Çα╕¡α╕╡α╕óα╕öα╕üα╣êα╕¡α╕Öα╕Üα╕▒α╕Öα╕ùα╕╢α╕ü","Review change"],
  confirm:["α╕óα╕╖α╕Öα╕óα╕▒α╕Öα╕Üα╕▒α╕Öα╕ùα╕╢α╕üα╣âα╕Ö Google Tasks","Confirm in Google Tasks"],
  cancel:["α╕óα╣ëα╕¡α╕Öα╕üα╕Ñα╕▒α╕Ü","Back"],
  before:["α╣Çα╕ºα╕Ñα╕▓α╣Çα╕öα╕┤α╕í","Current schedule"],
  after:["α╣Çα╕ºα╕Ñα╕▓α╣âα╕½α╕íα╣ê","New schedule"],
  noTime:["α╕óα╕▒α╕çα╣äα╕íα╣êα╣äα╕öα╣ëα╕òα╕▒α╣ëα╕ç","Not scheduled"],
  ok:["α╕Üα╕▒α╕Öα╕ùα╕╢α╕üα╣üα╕Ñα╕░α╕¡α╣êα╕▓α╕Öα╣Çα╕ºα╕Ñα╕▓α╣âα╕½α╕íα╣êα╕êα╕▓α╕ü Google Tasks α╣üα╕Ñα╣ëα╕º","Saved and verified in Google Tasks."],
  unknown:["α╕óα╕▒α╕çα╕óα╕╖α╕Öα╕óα╕▒α╕Öα╕£α╕Ñα╣äα╕íα╣êα╣äα╕öα╣ë α╣Çα╕èα╣çα╕ü Google Tasks α╕üα╣êα╕¡α╕Öα╕Ñα╕¡α╕çα╣âα╕½α╕íα╣ê α╕êα╕░α╣äα╕íα╣êα╕¬α╣êα╕çα╕ïα╣ëα╕│α╣âα╕½α╣ëα╣Çα╕¡α╕ç","CouldnΓÇÖt verify the result. Check Google Tasks before trying again. Vivian wonΓÇÖt retry automatically."],
  unsupported:["α╣Çα╕öα╣éα╕íα╕óα╕▒α╕çα╣äα╕íα╣êα╣üα╕üα╣ëα╕çα╕▓α╕Öα╕ùα╕╡α╣êα╕ùα╕│α╕ïα╣ëα╕│ α╕çα╕▓α╕Öα╕óα╣êα╕¡α╕ó α╕½α╕úα╕╖α╕¡α╕çα╕▓α╕Öα╕ùα╕╡α╣êα╣äα╕öα╣ëα╕úα╕▒α╕Üα╕íα╕¡α╕Üα╕½α╕íα╕▓α╕ó","This preview wonΓÇÖt edit repeating, assigned, or nested tasks."],
  error:["α╕Üα╕▒α╕Öα╕ùα╕╢α╕üα╣äα╕íα╣êα╕¬α╕│α╣Çα╕úα╣çα╕ê α╣Çα╕èα╣çα╕üα╕ºα╕▒α╕Ö/α╣Çα╕ºα╕Ñα╕▓α╣üα╕Ñα╕░α╣Çα╕éα╕òα╣Çα╕ºα╕Ñα╕▓ α╣üα╕Ñα╣ëα╕ºα╕Ñα╕¡α╕çα╕öα╕╣α╕úα╕▓α╕óα╕Ñα╕░α╣Çα╕¡α╕╡α╕óα╕öα╣âα╕½α╕íα╣ê","This change could not proceed. Check the date, time, and time zone, then open a new review."],
  info:["α╣Çα╕ºα╕Ñα╕▓α╕éα╕¡α╕çα╕çα╕▓α╕Öα╣âα╕Ö Google Tasks α╣éα╕öα╕óα╕òα╕úα╕ç α╣äα╕íα╣êα╣äα╕öα╣ëα╕¬α╕úα╣ëα╕▓α╕çα╣üα╕êα╣ëα╕çα╣Çα╕òα╕╖α╕¡α╕Öα╣üα╕óα╕üα╣âα╕Ö Vivian α╕üα╕▓α╕úα╣üα╕êα╣ëα╕çα╣Çα╕òα╕╖α╕¡α╕Öα╕êα╕úα╕┤α╕çα╕éα╕╢α╣ëα╕Öα╕¡α╕óα╕╣α╣êα╕üα╕▒α╕Üα╕üα╕▓α╕úα╕òα╕▒α╣ëα╕çα╕äα╣êα╕▓α╕éα╕¡α╕ç Google α╕Üα╕Öα╕¡α╕╕α╕¢α╕üα╕úα╕ôα╣î","This sets the taskΓÇÖs schedule in Google Tasks, not a separate Vivian timer. Device delivery depends on Google notification settings."],
} as const;
const friendly = (row?:Pick<Row,"scheduledDate"|"scheduledTime"|"timeZone">) => [row?.scheduledDate,row?.scheduledTime,row?.timeZone].filter(Boolean).join(" ");
export function TaskEditor({tasks, onSaved}:{tasks:Row[];onSaved:(task:Row)=>void}) {
  const {locale}=useVivianLocale();
  const label=(value:readonly [string,string])=>value[locale==="th"?0:1];
  const [task,setTask]=useState("");
  const [title,setTitle]=useState("");
  const [when,setWhen]=useState("");
  const [tz,setTz]=useState(()=>Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC");
  const [preview,setPreview]=useState<{plan:Ready;account:string}|null>(null);
  const [state,setState]=useState("idle");
  const busy=state==="busy";
  const blocked=busy||state==="unknown";
  async function send(action:"prepare"|"commit", body:unknown) {
    setState("busy");
    try {
      const token=getAuthToken(); if(!token) {setState("error");return;}
      const res=await fetch(base+action,{
        method:"POST",headers:{"Content-Type":"application/json",Authorization:"Bearer "+token},body:JSON.stringify(body),credentials:"same-origin",
        redirect:"error",cache:"no-store",signal:AbortSignal.timeout(30_000),
      });
      const result=await res.json() as Outcome;
      if (!result?.ok) { setState(result?.code==="unknown"?"unknown":result?.code==="unsupported"?"unsupported":"error"); return; }
      if (action==="prepare" && "confirmation" in result.data && typeof result.account==="string") {
        setPreview({plan:result.data,account:result.account});setState("idle");return;
      }
      if (action==="commit" && "id" in result.data) {
        setState("ok");setPreview(null);onSaved(result.data);return;
      }
      setState(action==="commit"?"unknown":"error");
    } catch { setState(action==="commit"?"unknown":"error"); }
  }
  function prepare(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (blocked || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(when)) return;
    const [scheduledDate,t]=when.split("T");
    const body={scheduledDate,scheduledTime:t+":00",timeZone:tz};
    void send("prepare",task ? {operation:"reschedule",taskId:task,...body} : {operation:"create",title,...body});
  }
  return <div className={styles.editor} data-task-editor>
    <h3>{label(wording.title)}</h3><small>{label(wording.info)}</small>
    {preview ? <div className={styles.draft} data-task-confirmation>
      <strong>{label(preview.plan.operation==="create"?wording.new:wording.title)}: {preview.plan.title}</strong>
      <small>{preview.account}</small>
      {preview.plan.before && <p>{label(wording.before)}: {friendly(preview.plan.before)||label(wording.noTime)}</p>}
      <p>{label(wording.after)}: {friendly(preview.plan)}</p>
      <button className={styles.action} type="button" disabled={blocked} onClick={()=>{
        const confirmation=preview.plan.confirmation;setPreview(null);void send("commit",{confirmation});
      }}>{label(wording.confirm)}</button>
      <button type="button" disabled={busy} onClick={()=>setPreview(null)}>{label(wording.cancel)}</button>
    </div> : <form onSubmit={prepare}>
      <div className={styles.field}>
        <span>{label(wording.task)}</span>
        <ChoiceSelect label={label(wording.task)} value={task} disabled={blocked}
          options={[{ value: "", label: label(wording.new) }, ...tasks.map(row => ({ value: row.id, label: row.title }))]}
          onChange={value => {
            const next = tasks.find(row => row.id === value);
            setTask(next?.id ?? "");
            setWhen(next?.scheduledDate && next.scheduledTime ? next.scheduledDate + "T" + next.scheduledTime.slice(0, 5) : "");
            if (next?.timeZone) setTz(next.timeZone);
          }} />
      </div>
      {!task && <label>{label(wording.taskTitle)}<input required maxLength={200} disabled={blocked} value={title} onChange={e=>setTitle(e.target.value)}/></label>}
      <label>{label(wording.time)}<input type="datetime-local" required disabled={blocked} value={when} onChange={e=>setWhen(e.target.value)}/></label>
      <label>{label(wording.tz)}<input required maxLength={80} disabled={blocked} value={tz} onChange={e=>setTz(e.target.value)}/></label>
      <button className={styles.action} disabled={blocked} type="submit">{label(wording.review)}</button>
    </form>}
    {(state==="ok" || state==="unknown" || state==="unsupported" || state==="error") &&
      <p role={state==="ok"?"status":"alert"}>{label(wording[state])}</p>}
  </div>;
}