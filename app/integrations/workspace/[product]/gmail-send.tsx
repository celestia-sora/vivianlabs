"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { getAuthToken } from "@/lib/auth/fetch";
import { notifyVivianAndroid } from "@/lib/vivian-android";
import { useVivianLocale } from "@/lib/i18n/client";
import { API, SERVICES } from "@/lib/google-workspace-prod/services";
import styles from "./workspace-write.module.css";

type Display={from:string;to:string;subject:string;body:string};
type Proof={id:string;receipt:string;expiresAt:number;display:Display};
type Pending=(Proof&{stage:"review"})|(Proof&{stage:"google";form:{message:string;title?:string;allowLabel:string;denyLabel:string}});
type Prior={id:string;stage:"review"|"google"|"busy"|"sent"|"denied"|"blocked"|"uncertain"};
type NewDraft={to:string;subject:string;body:string};
const zero={to:"",subject:"",body:""};
const sentUrl="https://mail.google.com/mail/#sent";

export default function GmailSend() {
  const {locale}=useVivianLocale();
  const t=(th:string,en:string)=>locale==="th"?th:en;
  const [available,setAvailable]=useState(false),[connected,setConnected]=useState(false),[busy,setBusy]=useState(false);
  const [draft,setDraft]=useState<NewDraft>(zero),[pending,setPending]=useState<Pending|null>(null);
  const [previous,setPrevious]=useState<Prior|null>(null),[verify,setVerify]=useState(false),[error,setError]=useState(false);
  const once=useRef(false),locked=useRef(false);
  const request=useCallback(async(action:string,payload?:unknown)=>{
    const token=getAuthToken();
    if(!token)throw Error("sign in required");
    const r=await fetch(API+"/gmail/send-"+action,{method:"POST",headers:{authorization:"Bearer "+token,
      ...(payload!==undefined?{"content-type":"application/json"}:{})},...(payload!==undefined?{body:JSON.stringify(payload)}:{}),
      redirect:"error",cache:"no-store",signal:AbortSignal.timeout(58_000)});
    return {ok:r.ok,status:r.status,data:await r.json()};
  },[]);
  const sync=useCallback(async()=>{
    const r=await request("status");
    if(!r.ok)throw Error("status unavailable");
    setAvailable(true);setConnected(r.data.connected===true);setPrevious(r.data.previous??null);setVerify(false);
  },[request]);
  useEffect(()=>{
    if(once.current)return;once.current=true;
    const callback=new URL(window.location.href).searchParams.get("oauth")==="send-finish";
    if(callback)history.replaceState(null,"",SERVICES.gmail.page);
    void (async()=>{
      if(callback){
        try{const r=await request("finish");if(!r.ok)throw Error();}
        catch{setError(true);}
      }
      await sync();
    })().catch(()=>undefined);
  },[request,sync]);
  async function act(fn:()=>Promise<void>,outcomeUnknown=false) {
    if(locked.current)return;
    locked.current=true;setBusy(true);setError(false);
    try{await fn();}catch{if(outcomeUnknown)setVerify(true);else setError(true);}
    finally{locked.current=false;setBusy(false);}
  }
  async function connect(){
    if(notifyVivianAndroid("browser-connect"))return;
    const r=await request("start");
    if(!r.ok)throw Error();
    const url=new URL(r.data.url);
    if(url.origin!=="https://accounts.google.com" || url.pathname!=="/o/oauth2/v2/auth")throw Error("invalid consent destination");
    window.location.assign(url.href);
  }
  async function disconnect(){
    const r=await request("disconnect");
    if(!r.ok)throw Error();
    setConnected(false);setPending(null);setPrevious(r.data.previous??null);setDraft(zero);
  }
  function stage(e:FormEvent<HTMLFormElement>){
    e.preventDefault();
    void act(async()=>{
      const r=await request("review",draft);
      if(!r.ok){
        if(r.data.code==="locked")await sync();
        throw Error();
      }
      setPending(r.data as Pending);setPrevious(null);setVerify(false);
    });
  }
  function decide(choice?:"allow-once"|"deny-once"){
    const proof=pending;
    if(!proof || (proof.stage==="google")!==(choice!==undefined)) return;
    void act(async()=>{
      setPending(null);
      const r=await request(choice?"decision":"confirm",{id:proof.id,receipt:proof.receipt,...(choice?{decision:choice}:{})});
      if(!r.ok){
        // The browser may not know whether the POST reached the application. Reconcile status,
        // never issue a second mutation or restage the same text automatically.
        setVerify(true);
        return;
      }
      if(r.data.stage==="google"){
        setPending(r.data as Pending);return;
      }
      if(!["sent","denied","blocked","uncertain"].includes(r.data.stage) || r.data.id!==proof.id)throw Error("receipt");
      setPrevious({id:proof.id,stage:r.data.stage});
      if(r.data.stage==="sent" || r.data.stage==="uncertain")setDraft(zero);
    },true);
  }
  function clear(id:string,action:"discard"|"new-email"|"checked-sent"){
    void act(async()=>{
      const r=await request("clear",{id,action});
      if(!r.ok)throw Error();
      setPending(null);setPrevious(null);setVerify(false);
      if(action!=="discard")setDraft(zero);
    });
  }
  if(!available)return null;
  return <section aria-label={t("ส่งผ่าน Gmail","Send through Gmail")} className={styles.workspaceWrite}>
    <h2>{t("ส่งผ่าน Gmail","Send through Gmail")}</h2>
    <p>{t("ส่งข้อความใหม่ถึงผู้รับคนเดียว ไม่มีไฟล์แนบ ต้องตรวจข้อความก่อนส่งทุกครั้ง","Send one new plain-text email at a time. Preview and approve the exact email every time.")}</p>
    <div className={styles.actions}>
      <button type="button" disabled={busy || !!pending || verify || previous?.stage==="busy"}
        onClick={()=>void act(connected?disconnect:connect)}>{connected?
        t("ปิดสิทธิ์ส่งใน Vivian","Disconnect send access in Vivian"):
        t("ให้สิทธิ์ส่งอีเมล","Connect Gmail send access")}</button>
    </div>
    {connected&&!pending&&!previous&&!verify&&<form onSubmit={stage}>
      <label>{t("ถึง","To")}<input required maxLength={254} type="email" value={draft.to} onChange={e=>setDraft({...draft,to:e.target.value})}/></label>
      <label>{t("หัวเรื่อง","Subject")}<input required maxLength={160} value={draft.subject} onChange={e=>setDraft({...draft,subject:e.target.value})}/></label>
      <label>{t("ข้อความ","Message")}<textarea aria-label={t("ข้อความ","Message")} required maxLength={5000} value={draft.body} onChange={e=>setDraft({...draft,body:e.target.value})}/></label>
      <div className={styles.actions}><button disabled={busy} type="submit">{t("ตรวจอีเมลก่อนส่ง","Review email before sending")}</button></div>
    </form>}
    {pending&&<div role="region" aria-label={t("อีเมลฉบับที่จะส่ง","Exact outgoing email")} className={styles.workspaceReview}>
      <h3>{pending.stage==="google"?t("Gmail ขออนุญาตส่ง","Gmail asks for approval"):t("อีเมลฉบับที่จะส่ง","Exact outgoing email")}</h3>
      <p>{t("จาก: ","From: ")}<bdi>{pending.display.from}</bdi></p>
      <p>{t("ถึง: ","To: ")}<bdi>{pending.display.to}</bdi></p>
      <p><strong dir="auto">{pending.display.subject}</strong></p>
      <p dir="auto" className={styles.workspaceDraft}>{pending.display.body}</p>
      {pending.stage==="google"?<>
        <div className={styles.googleConfirmation}>
          <p><b>Gmail · gmailmcp.googleapis.com</b></p>
          {pending.form.title&&<p>{pending.form.title}</p>}
          <p dir="auto" className={styles.workspaceDraft}>{pending.form.message}</p>
        </div>
        <div className={styles.actions}>
          <button type="button" disabled={busy} onClick={()=>decide("allow-once")}>{pending.form.allowLabel}</button>
          <button type="button" disabled={busy} onClick={()=>decide("deny-once")}>{pending.form.denyLabel}</button>
        </div>
      </>:<>
        <p>{t("เมื่อยืนยัน Gmail อาจส่งทันที หรือขอให้กดอนุญาตอีกครั้ง","Confirming may send this now. Gmail may ask you to approve once more.")}</p>
        <div className={styles.actions}>
          <button type="button" disabled={busy} onClick={()=>decide()}>{t("ยืนยันส่งอีเมลฉบับนี้","Confirm this exact email")}</button>
          <button type="button" disabled={busy} onClick={()=>clear(pending.id,"discard")}>{t("กลับไปแก้","Back to edit")}</button>
        </div>
      </>}
    </div>}
    {previous&&!pending&&!verify&&<div aria-live="polite">
      {previous.stage==="sent"&&<p>{t("Gmail ยืนยันว่าส่งแล้ว","Gmail confirmed the email was sent.")}</p>}
      {previous.stage==="denied"&&<p>{t("ยกเลิกแล้ว Gmail ไม่ส่งอีเมล","Declined. Gmail did not send this email.")}</p>}
      {previous.stage==="blocked"&&<p>{t("ไม่ได้ส่ง Gmail หรือสิทธิ์การเชื่อมต่อบล็อกไว้","Nothing sent. Gmail or the connection blocked this action.")}</p>}
      {previous.stage==="busy"&&<p>{t("ยังรอผลจาก Gmail อย่าเพิ่งส่งซ้ำ","Waiting for Gmail. Don't resend.")}</p>}
      {(previous.stage==="review"||previous.stage==="google")&&<p>{t("มีอีเมลรอยืนยันในแท็บเดิม ถ้าปิดแท็บไปแล้ว ให้ทิ้งรายการนี้ก่อน","A review is open in the original tab. If you closed it, discard the review before starting over.")}</p>}
      {previous.stage==="uncertain"&&<p>{t("ไม่ทราบว่าส่งสำเร็จไหม เปิด Gmail แล้วเช็กโฟลเดอร์ส่งแล้วของบัญชีที่เชื่อมไว้ก่อน","We couldn't verify the send. Check Sent in the connected Gmail account before starting another email.")}</p>}
      <div className={styles.actions}>
        {previous.stage==="uncertain"?<>
          <a href={sentUrl} target="_blank" rel="noreferrer">{t("เปิด Gmail: ส่งแล้ว","Open Gmail Sent")}</a>
          <button type="button" disabled={busy} onClick={()=>clear(previous.id,"checked-sent")}>{t("เช็กใน Gmail แล้ว","I checked Gmail Sent")}</button>
        </>:previous.stage==="busy"?
          <button type="button" disabled={busy} onClick={()=>void act(sync)}>{t("เช็กสถานะ","Check status")}</button>:
          previous.stage==="review"||previous.stage==="google"?
            <button type="button" disabled={busy} onClick={()=>clear(previous.id,"discard")}>{t("ทิ้งรายการรอยืนยัน","Discard pending review")}</button>:
            <button type="button" disabled={busy} onClick={()=>clear(previous.id,"new-email")}>{t("เขียนอีเมลใหม่","Write another email")}</button>}
      </div>
    </div>}
    {verify&&<div role="alert"><p>{t("ยังยืนยันผลไม่ได้ เช็กสถานะก่อนส่งใหม่","The result is unverified. Check status before starting another email.")}</p>
      <div className={styles.actions}><button type="button" disabled={busy} onClick={()=>void act(sync)}>{t("เช็กสถานะ","Check status")}</button></div>
    </div>}
    {busy&&<p role="status">{t("รอแป๊บนึงนะ","One moment.")}</p>}
    {error&&<p role="alert">{t("ทำรายการไม่ได้ ลองเช็กการเชื่อมต่อหรือข้อมูลอีเมล","Couldn't finish that step. Check the connection or email details.")}</p>}
  </section>;
}
