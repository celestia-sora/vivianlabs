"use client";
import Link from "next/link";
import {useCallback,useEffect,useRef,useState} from "react";
import {getAuthToken} from "@/lib/auth/fetch";
import {useVivianLocale} from "@/lib/i18n/client";
import styles from "./tasks.module.css";

type Task={id:string;title:string;dueDate?:string;scheduledDate?:string};
const words={
  back:["‹ เพิ่มเติม","‹ More","‹ その他","‹ 더보기","‹ 更多"],
  detail:["ดูงานที่ยังไม่เสร็จในรายการหลักของคุณได้ครั้งละ 5 งาน Vivian อ่านได้อย่างเดียว และจะไม่แก้ไขงาน","View up to five open tasks from your default list. Vivian can read them, not edit them.","既定リストの未完了タスクを最大5件表示。Vivian は読み取り専用です。","기본 목록의 미완료 작업을 최대 5개까지 볼 수 있어요. Vivian은 읽기만 해요.","查看默认列表中最多五项未完成的任务。Vivian 只能读取，不能修改。"],
  connect:["เชื่อมต่อ Google Tasks","Connect Google Tasks","Google Tasks に接続","Google Tasks 연결","连接 Google Tasks"],
  read:["ดูงานของฉัน","Show my tasks","タスクを見る","내 작업 보기","查看我的任务"],
  disconnect:["ยกเลิกการเชื่อมต่อ","Disconnect","接続を解除","연결 해제","断开连接"],
  wait:["รอสักครู่…","One moment…","処理中…","잠시만요…","请稍候…"],
  fail:["ยังเชื่อมต่อไม่ได้ ลองใหม่อีกครั้ง","Couldn’t complete that. Try again.","処理できませんでした。もう一度お試しください。","완료하지 못했어요. 다시 시도하세요.","未能完成操作，请重试。"],
  denied:["บัญชีนี้ยังใช้ฟีเจอร์ทดสอบไม่ได้","This pilot isn’t available for this account.","このアカウントでは利用できません。","이 계정에서는 사용할 수 없어요.","此账号暂无试用权限。"],
  login:["เข้าสู่ระบบ Vivian","Sign in to Vivian","Vivian にログイン","Vivian 로그인","登录 Vivian"],
  empty:["ไม่มีงานค้างในรายการหลัก","No open tasks in your default list.","未完了のタスクはありません。","미완료 작업이 없어요.","没有未完成的任务。"],
  more:["ยังมีงานอีกใน Google Tasks","More tasks are available in Google Tasks.","Google Tasks に他のタスクがあります。","Google Tasks에 다른 작업이 더 있어요.","更多任务请在 Google Tasks 中查看。"],
  ready:["เชื่อมแล้ว · อ่านอย่างเดียว (สูงสุด 30 นาที)","Connected · read-only (up to 30 minutes)","接続済み · 読み取り専用（最大30分）","연결됨 · 읽기 전용 (최대 30분)","已连接 · 只读（最长 30 分钟）"],
  cancelled:["การเชื่อมต่อถูกยกเลิกหรือหมดเวลา","Connection cancelled or expired.","接続を中止したか、有効期限が切れました。","연결이 취소되었거나 만료되었어요.","连接已取消或过期。"],
} as const;
export default function Tasks(){
  const {label}=useVivianLocale(), [connected,setConnected]=useState(false), [busy,setBusy]=useState(true);
  const [notice,setNotice]=useState<"fail"|"cancelled"|"login"|"denied"|null>(null);
  const [rows,setRows]=useState<Task[]|null>(null),[more,setMore]=useState(false);
  const once=useRef(false);
  const run=useCallback(async(action:string)=>{
    setBusy(true);setNotice(null);
    try{
      const token=getAuthToken(); if(!token){setNotice("login");return;}
      const r=await fetch("/api/google/tasks/"+action,{method:"POST",headers:{Authorization:"Bearer "+token},cache:"no-store"});
      if(!r.ok){setRows(null); if(r.status===401 || r.status===404) setConnected(false);
        if(r.status===409 && action==="read") setConnected(false);
        setNotice(r.status===401?"login":r.status===404?"denied":"fail");return;}
      const data=await r.json();
      if(action==="start"){
        const url=new URL(data.url); if(url.origin!=="https://accounts.google.com" || url.pathname!=="/o/oauth2/v2/auth") throw Error();
        window.location.assign(url.href);return;
      }
      setConnected(data.connected===true);
      setRows(action==="read" && Array.isArray(data.tasks)?data.tasks:null);
      setMore(action==="read" && data.moreAvailable===true);
    }catch{setRows(null);setNotice("fail");} finally{setBusy(false);}
  },[]);
  useEffect(()=>{
    if(once.current)return;once.current=true;
    const flag=new URL(location.href).searchParams.get("oauth");
    if(flag)history.replaceState(null,"","/integrations/google-tasks");
    if(flag==="cancelled"){queueMicrotask(()=>{setNotice("cancelled");setBusy(false);});return;}
    queueMicrotask(()=>void run(flag==="finish"?"finish":"status"));
  },[run]);
  return <main className={styles.main}>
    <Link href="/more">{label(words.back)}</Link>
    <h1>Google Tasks</h1><p>{label(words.detail)}</p>
    <p role="status" aria-live="polite">{busy?label(words.wait):notice?label(words[notice]):connected?label(words.ready):null}</p>
    <div className={styles.actions}>
    {notice==="login"?<Link href="/login">{label(words.login)}</Link>:notice!=="denied" && <>
      <button disabled={busy} onClick={()=>void run(connected?"read":"start")}>{label(words[connected?"read":"connect"])}</button>
      {connected && <button disabled={busy} onClick={()=>void run("disconnect")}>{label(words.disconnect)}</button>}
    </>}</div>
    {rows && (rows.length?<ul>{rows.map(t=><li key={t.id}><bdi>{t.title}</bdi>{(t.scheduledDate||t.dueDate)&&<small>{t.scheduledDate||t.dueDate}</small>}</li>)}</ul>:<p>{label(words.empty)}</p>)}
    {rows && more && <p>{label(words.more)}</p>}
  </main>
}
