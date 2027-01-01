"use client";

import { ChoiceSelect } from "@/app/components/choice-select";

import { useEffect, useState, useRef, useCallback, type FormEvent } from "react";
import { getAuthToken } from "@/lib/auth/fetch";
import { useVivianLocale } from "@/lib/i18n/client";
import { SERVICES, type Product } from "@/lib/google-workspace-prod/services";
import styles from "./workspace-write.module.css";

type Row={id:string;title:string;start?:string;end?:string};
type Display={kind:"calendar-new"|"calendar-edit"|"gmail-new"|"gmail-copy";title:string;start?:string;end?:string;to?:string;body?:string};
type Review={id:string;receipt:string;expiresAt:number;display:Display};
type Outcome="saved"|"uncertain"|"expired"|"blocked"|"failed"|null;
const toLocal=(raw?:string)=>{
  if(!raw || raw.length<=10)return "";
  const d=new Date(raw);
  return Number.isFinite(d.valueOf())?new Date(d.valueOf()-d.getTimezoneOffset()*60_000).toISOString().slice(0,16):"";
};
function toInstant(raw:string) {
  if(!raw)return null;
  const d=new Date(raw);
  return toLocal(d.toString())===raw?d.toISOString():null;
}
function fmt(raw?:string) {
  if(!raw)return "";
  const d=new Date(raw);
  return Number.isFinite(d.valueOf())?d.toLocaleString(undefined,{dateStyle:"medium",timeStyle:"short"}):"";
}
const tz=()=>Intl.DateTimeFormat().resolvedOptions().timeZone;

export default function WorkspaceWrite({product,events,onEventSaved}:{product:Product;events:Row[];onEventSaved:()=>void}){
  const {locale}=useVivianLocale();
  const t=(th:string,en:string)=>locale==="th"?th:en;
  const calendar=product==="calendar";
  const [available,setAvailable]=useState(false),[connected,setConnected]=useState(false),[busy,setBusy]=useState(false);
  const [start,setStart]=useState(""),[end,setEnd]=useState(""),[title,setTitle]=useState("");
  const [to,setTo]=useState(""),[body,setBody]=useState(""),[target,setTarget]=useState(""),[owned,setOwned]=useState<string|null>(null);
  const [copy,setCopy]=useState(false),[review,setReview]=useState<Review|null>(null),[outcome,setOutcome]=useState<Outcome>(null);
  const [lastKind,setLastKind]=useState<Display["kind"]|null>(null);
  const once=useRef(false),working=useRef(false);
  const request=useCallback(async(action:string,payload?:unknown)=>{
    const token=getAuthToken();
    if(!token)throw Error("sign-in");
    const response=await fetch("/api/google/workspace/"+product+"/write-"+action,{
      method:"POST",headers:{Authorization:"Bearer "+token,...(payload!==undefined?{"Content-Type":"application/json"}:{})},
      ...(payload!==undefined?{body:JSON.stringify(payload)}:{}),cache:"no-store",redirect:"error",signal:AbortSignal.timeout(58_000),
    });
    return {ok:response.ok,status:response.status,data:await response.json()};
  },[product]);
  useEffect(()=>{
    if(once.current)return;once.current=true;
    const url=new URL(window.location.href);
    const callback=url.searchParams.get("oauth")==="write-finish";
    if(callback)history.replaceState(null,"",SERVICES[product].page);
    void request(callback?"finish":"status").then((result)=>{
      if(result.ok){setAvailable(true);setConnected(result.data.connected===true);}
      else if(callback) {setAvailable(result.status!==404);setOutcome("failed");}
    }).catch(()=>undefined);
  },[request,product]);
  async function run<T>(next:()=>Promise<T>) {
    if(working.current)return;
    working.current=true;setBusy(true);
    try{await next();}finally{working.current=false;setBusy(false);}
  }
  function connect(){
    void run(async()=>{
      setOutcome(null);
      try{
        const result=await request("start");
        if(!result.ok)throw Error("consent");
        const url=new URL(result.data.url);
        if(url.origin!=="https://accounts.google.com"||url.pathname!=="/o/oauth2/v2/auth")throw Error("unexpected redirect");
        window.location.assign(url.href);
      }catch{setOutcome("failed");}
    });
  }
  function selectTarget(id:string) {
    setTarget(id);const row=events.find(item=>item.id===id);
    setTitle(row?.title??"");setStart(toLocal(row?.start));setEnd(toLocal(row?.end));setOutcome(null);
  }
  function stage(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void run(async()=>{
      setOutcome(null);
      const payload=calendar
        ? target ? {kind:"calendar-edit",target,title,start:toInstant(start),end:toInstant(end)}
          : {kind:"calendar-new",title,start:toInstant(start),end:toInstant(end)}
        : copy&&owned ? {kind:"gmail-copy",handle:owned,to,title,body} : {kind:"gmail-new",to,title,body};
      try{
        const result=await request("review",payload);
        if(!result.ok){setOutcome(result.data.code==="stale"?"expired":result.data.code==="not-safe"?"blocked":"failed");return;}
        setReview(result.data as Review);
      }catch{setOutcome("failed");}
    });
  }
  function cancel(){
    const current=review;if(!current)return;
    void run(async()=>{
      try{
        const result=await request("cancel",{id:current.id});
        if(!result.ok)throw Error("cancel review");
        setReview(null);setOutcome(null);
      }catch{setOutcome("failed");}
    });
  }
  function confirm(){
    const current=review;if(!current)return;
    setReview(null);
    void run(async()=>{
      try{
        const result=await request("confirm",{id:current.id,receipt:current.receipt});
        if(!result.ok){
          setOutcome(result.data.code==="uncertain"?"uncertain":
            result.data.code==="expired-review"||result.data.code==="stale"?"expired":
            result.data.code==="not-safe"?"blocked":"failed");
          return;
        }
        if(result.data.verified!==true)throw Error("receipt");
        setLastKind(current.display.kind);setOutcome("saved");
        if(calendar){setTarget("");setTitle("");setStart("");setEnd("");onEventSaved();}
        else{setOwned(typeof result.data.handle==="string"?result.data.handle:null);setCopy(false);}
      }catch{setOutcome("uncertain");}
    });
  }
  function disconnect(){
    void run(async()=>{
      try{
        const result=await request("disconnect");
        if(!result.ok)throw Error("disconnect");
        setConnected(false);setOwned(null);setReview(null);setOutcome(null);
      }catch{setOutcome("failed");}
    });
  }
  if(!available)return null;
  return <section aria-label={calendar?"Calendar editing":"Gmail drafts"} className={styles.workspaceWrite}>
    <h2>{calendar?t("บันทึกอีเวนต์ส่วนตัว","Save personal events"):t("บันทึกฉบับร่าง Gmail","Save Gmail drafts")}</h2>
    <p>{calendar?t("เฉพาะปฏิทินหลักส่วนตัว ไม่เชิญแขก","Private events on your primary calendar only. No invitations."):
      t("บันทึกร่างอย่างเดียว ไม่ส่งอีเมล","Saving a draft does not send email.")}</p>
    {!connected?<div className={styles.actions}><button type="button" disabled={busy} onClick={connect}>
      {calendar?t("อนุญาตสร้างและแก้อีเวนต์","Allow personal event writes"):t("อนุญาตบันทึกฉบับร่าง","Allow Gmail draft writes")}
    </button></div>:<button type="button" disabled={busy} onClick={disconnect}>{t("ยกเลิกสิทธิ์เขียนใน Vivian","Disconnect write access in Vivian")}</button>}
    {connected && !review && outcome!=="uncertain" && <form onSubmit={stage}>
      {calendar && events.some(event => toLocal(event.start) && toLocal(event.end)) && <div className={styles.field}>
        <span>{t("อีเวนต์ที่จะบันทึก", "Event to save")}</span>
        <ChoiceSelect label={t("อีเวนต์ที่จะบันทึก", "Event to save")} value={target} onChange={selectTarget} disabled={busy}
          options={[{ value: "", label: t("สร้างอีเวนต์ใหม่", "Create a new event") },
            ...events.filter(event => toLocal(event.start) && toLocal(event.end)).map(event => ({ value: event.id, label: event.title }))]} />
      </div>}
      {!calendar&&owned&&<label><input type="checkbox" checked={copy} onChange={e=>setCopy(e.target.checked)}/>
        {t("บันทึกฉบับแก้เป็นสำเนา (เก็บต้นฉบับไว้)","Save an edited copy (keep the original)")}</label>}
      {!calendar&&<label>{t("ถึง","To")}<input required maxLength={254} type="email" value={to} onChange={e=>setTo(e.target.value)}/></label>}
      <label>{calendar?t("ชื่ออีเวนต์","Event title"):t("หัวข้อ","Subject")}<input required maxLength={160} value={title} onChange={e=>setTitle(e.target.value)}/></label>
      {calendar?<><small>{t("โซนเวลาอุปกรณ์: ","Device time zone: ")}{tz()}</small>
        <label>{t("เริ่ม","Starts")}<input required type="datetime-local" value={start} onChange={e=>setStart(e.target.value)}/></label>
        <label>{t("จบ","Ends")}<input required type="datetime-local" value={end} onChange={e=>setEnd(e.target.value)}/></label>
      </>:<label>{t("ข้อความ","Message")}<textarea aria-label={t("ข้อความ","Message")} maxLength={5000} required value={body} onChange={e=>setBody(e.target.value)}/></label>}
      <div className={styles.actions}><button type="submit" disabled={busy}>{t("รีวิวก่อนบันทึก","Review before saving")}</button></div>
    </form>}
    {review&&<div role="region" aria-label="Exact write review" className={styles.workspaceReview}>
      <h3>{t("เช็กก่อนยืนยัน","Review the exact change")}</h3>
      {review.display.to&&<p>{t("ถึง: ","To: ")}<bdi>{review.display.to}</bdi></p>}
      <strong>{review.display.title}</strong>
      {review.display.start&&<p>{fmt(review.display.start)} · {fmt(review.display.end)} ({tz()})</p>}
      {review.display.body&&<p className={styles.workspaceDraft}>{review.display.body}</p>}
      {review.display.kind==="gmail-copy"&&<p>{t("สร้างสำเนา ไม่เปลี่ยนร่างเดิม","Creates a new edited copy. The original stays untouched.")}</p>}
      {!calendar&&<p>{t("ไม่ส่งอีเมล","No email will be sent.")}</p>}
      <div className={styles.actions}>
        <button type="button" disabled={busy} onClick={confirm}>{calendar?t("ยืนยันบันทึกอีเวนต์","Confirm event save"):t("ยืนยันบันทึกร่าง ไม่ส่ง","Confirm draft save, do not send")}</button>
        <button type="button" disabled={busy} onClick={cancel}>{t("ยกเลิก","Cancel")}</button>
      </div>
    </div>}
    {busy&&<p role="status">{t("รอสักครู่…","One moment…")}</p>}
    {outcome==="saved"&&<p role="status">{calendar?t("ยืนยันว่าอีเวนต์ถูกบันทึกแล้ว","Event saved and verified."):
      lastKind==="gmail-copy"?t("ยืนยันว่าบันทึกสำเนาแล้ว ร่างเดิมอยู่ครบ ยังไม่ส่ง","Edited copy saved and verified. The original remains. Nothing was sent."):
        t("ยืนยันว่าบันทึกร่างแล้ว ยังไม่ส่ง","Draft saved and verified. Nothing was sent.")}</p>}
    {outcome==="expired"&&<p role="alert">{t("ข้อมูลเปลี่ยนหรือรีวิวหมดอายุ ยังไม่บันทึก","The item changed or the review expired. Nothing was saved.")}</p>}
    {outcome==="blocked"&&<p role="alert">{t("รายการนี้แก้แบบปลอดภัยไม่ได้ ยังไม่บันทึก","This item is not eligible for a safe change. Nothing was saved.")}</p>}
    {outcome==="failed"&&<p role="alert">{t("บันทึกไม่ได้ ลองเช็กการเชื่อมต่อก่อน","Could not save. Check the connection first.")}</p>}
    {outcome==="uncertain"&&<div role="alert">
      <p>{t("ยังยืนยันผลไม่ได้ เช็กใน Google ก่อนทำซ้ำ","The result could not be verified. Check in Google before trying again.")}</p>
      <button type="button" onClick={()=>setOutcome(null)}>{t("เช็กใน Google แล้ว","I checked in Google")}</button>
    </div>}
  </section>;
}
