"use client";

import { useEffect, useState } from "react";
import { ChoiceSelect } from "@/app/components/choice-select";
import { X, Brain } from "lucide-react";
import { authFetch } from "@/lib/auth/fetch";
import { useVivianLocale } from "@/lib/i18n/client";
import { CHAT_MESSAGES } from "@/lib/i18n/chat";
import styles from "./dots.module.css";

type Plan = { messages:number; facts:number; titles:number; examples:string[]; token:string };
type Greeting = {event:"interview"|"exam"|"presentation"|"practice"; after:boolean};
async function request(body:object,signal?:AbortSignal) {
  const response = await authFetch("/api/memory/lifecycle", { method:"POST",
    headers:{"Content-Type":"application/json"},body:JSON.stringify(body),signal });
  if (!response.ok) throw new Error(String(response.status));
  return response.json();
}

export function MemoryTools({command, close, refresh, disabled}:{
  command:string|null; close:()=>void; refresh:(removed?:string[], titles?:string[])=>Promise<void>; disabled:boolean;
}) {
  const {t} = useVivianLocale(CHAT_MESSAGES);
  const [open,setOpen] = useState(false);
  const [days,setDays] = useState<number|null>(null);
  const [greeting,setGreeting] = useState<Greeting|null>(null);
  const [undo,setUndo] = useState(false);
  const [correct,setCorrect] = useState(false);
  const [find,setFind] = useState(command??"");
  const [change,setChange] = useState("");
  const [plan,setPlan] = useState<Plan|null>(null);
  const [busy,setBusy] = useState(false);
  const [notice,setNotice] = useState("");
  useEffect(()=>{
    const controller = new AbortController();
    const timer = setTimeout(()=>{
      void request({action:"open",zone:Intl.DateTimeFormat().resolvedOptions().timeZone},controller.signal)
        .then(data=>{
          if (controller.signal.aborted || ![0,1,7].includes(data.days)) return;
          setDays(data.days);
          setUndo(data.undo);
          if (!command) setGreeting(data.greeting??null);
        }).catch(()=>{});
    },250);
    return ()=>{clearTimeout(timer);controller.abort();};
  },[command]);
  async function run(action:"correct"|"forget"|"undo"|"frequency",frequency?:number) {
    if (busy || disabled) return;
    setBusy(true);
    setNotice("");
    try {
      const data = await request({action,find,change:correct?change:null,token:plan?.token,days:frequency});
      if (action==="frequency") { setDays(frequency!);setGreeting(null);return; }
      if (data.empty) {setPlan(null);setNotice(t("No memory matches"));return;}
      if (data.token) {setPlan(data);return;}
      if (!data.ok) throw new Error();
      setPlan(null);setFind("");setChange("");setGreeting(null);
      setUndo(action==="correct");
      await refresh(data.removed,data.titles);
      setNotice(t("Memory updated"));
    } catch(error) {
      setPlan(null);
      setNotice(t(error instanceof Error && error.message==="409"?"Preview changed":"Memory unavailable"));
    } finally {setBusy(false);}
  }
  if (days===null && !command) return null;
  return <section className={styles.memory} aria-label={t("Manage memory")}>
    {!open && !command ? <div className={styles.tools}>
      <button type="button" disabled={disabled} onClick={()=>setOpen(true)}><Brain size={15}/> {t("Manage memory")}</button>
      {greeting && !disabled && <>
        <span>{greeting.event==="practice" ? t("Practice reflection")
          : <>{t(greeting.event)} · {t(greeting.after?"Follow up":"Today encouragement")}</>}</span>
        <button aria-label={t("Close dots")} onClick={()=>setGreeting(null)}><X size={14}/></button>
      </>}
    </div> : <fieldset disabled={busy || disabled}>
      <div className={styles.tools}>
        <strong>{t("Manage memory")}</strong>
        <button type="button" aria-label={t("Close dots")} onClick={()=>{
          setOpen(false);setPlan(null);setNotice("");setFind("");setChange("");close();
        }}><X size={16}/></button>
      </div>
      {days !== null && <div className={styles.frequency}>
        <span>{t("Follow up frequency")}</span>
        <ChoiceSelect label={t("Follow up frequency")} value={String(days)} disabled={busy || disabled}
          options={[{ value: "0", label: t("Off") }, { value: "1", label: t("Daily") }, { value: "7", label: t("Weekly") }]}
          onChange={value => void run("frequency", Number(value))} />
      </div>}
      {!plan ? <form onSubmit={event => { event.preventDefault(); void run(correct ? "correct" : "forget"); }}>
        <ChoiceSelect label={t("Memory action")} value={correct ? "correct" : "forget"} disabled={busy || disabled}
          options={[{ value: "forget", label: t("Forget everywhere") }, { value: "correct", label: t("Correct everywhere") }]}
          onChange={value => setCorrect(value === "correct")} />
        <input required minLength={2} maxLength={160} placeholder={t("Exact phrase")} aria-label={t("Exact phrase")}
          value={find} onChange={e=>setFind(e.target.value)}/>
        {correct && <input required maxLength={160} value={change} placeholder={t("Replacement")} aria-label={t("Replacement")} onChange={e=>setChange(e.target.value)}/>}
        <button type="submit">{t("Review")}</button>
      </form> : <>
        <strong>{find}{correct && " → "+change}</strong>
        <p>{t("Affected",{messages:plan.messages,facts:plan.facts,titles:plan.titles})}</p>
        {plan.examples.map((sample,i)=><p key={i}>“{sample}”</p>)}
        <p>{t(correct?"Correction warning":"Forget warning")}</p>
        <button onClick={()=>setPlan(null)}>{t("Back to edit")}</button>
        <button className={styles.confirm} onClick={()=>void run(correct?"correct":"forget")}>{t(correct?"Correct everywhere":"Confirm forget")}</button>
      </>}
      {undo && !plan && <button onClick={()=>void run("undo")}>{t("Undo correction")}</button>}
      {notice && <p role="status">{notice}</p>}
    </fieldset>}
  </section>;
}
