"use client";
import Link from "next/link";
import { PluginsBackLink } from "@/app/components/plugins-entry";
import {useCallback,useEffect,useRef,useState} from "react";
import {getAuthToken} from "@/lib/auth/fetch";
import {notifyVivianAndroid} from "@/lib/vivian-android";
import {useVivianLocale} from "@/lib/i18n/client";
import styles from "./tasks.module.css";

type Task={id:string;title:string;dueDate?:string;scheduledDate?:string};
const words={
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
  ready:["เชื่อมแล้ว · อ่านอย่างเดียว","Connected · read-only","接続済み · 読み取り専用","연결됨 · 읽기 전용","已连接 · 只读"],
  testing:["Google ยังอยู่ในโหมดทดสอบ ต้องเชื่อมใหม่ทุก 7 วัน หรือเร็วกว่านั้นถ้าสิทธิ์ถูกยกเลิก","Google is in testing mode. Reconnect every 7 days, or sooner if access is revoked.","Google はテストモードです。7日ごと、またはアクセスが取り消された場合に再接続してください。","Google은 테스트 모드예요. 7일마다 또는 권한이 취소되면 다시 연결하세요.","Google 目前处于测试模式。请每 7 天重新连接；如果访问权被撤销，请提前重连。"],
  personal:["โหมดส่วนตัวสำหรับเจ้าของบัญชีเท่านั้น Vivian ให้เชื่อมได้นานสูงสุด 90 วัน ถ้า Google ตัดสิทธิ์ก่อน ให้เชื่อมใหม่อีกครั้ง","Personal mode is for the owner only. Vivian keeps the connection for up to 90 days. Reconnect sooner if Google ends access.","個人モードはアカウント所有者専用です。Vivian での接続期間は最大90日です。Google がアクセスを終了した場合は再接続してください。","개인 모드는 계정 소유자만 사용할 수 있어요. Vivian 연결은 최대 90일 유지돼요. Google이 권한을 먼저 종료하면 다시 연결하세요.","个人模式仅限账号所有者。Vivian 最多保留连接 90 天；若 Google 提前终止访问，请重新连接。"],
  reconnect:["สิทธิ์ Google หมดอายุหรือถูกยกเลิก กดเชื่อมใหม่ได้เลย","Google access expired or was revoked. Connect again to continue.","Google のアクセスが期限切れか取り消されました。再接続してください。","Google 권한이 만료되었거나 취소되었어요. 다시 연결하세요.","Google 授权已过期或被撤销，请重新连接。"],
  retry:["Google Tasks ยังไม่พร้อม ลองดูงานอีกครั้งในอีกสักครู่","Google Tasks isn’t responding yet. Try showing tasks again in a moment.","Google Tasks に接続できません。少し待ってから再試行してください。","Google Tasks에 연결할 수 없어요. 잠시 후 다시 시도하세요.","暂时无法连接 Google Tasks，请稍后重试。"],
  consent:["ยังไม่ได้สิทธิ์ต่ออายุจาก Google กรุณากดเชื่อมใหม่แล้วอนุญาตอีกครั้ง","Google didn’t grant renewal access. Connect again and approve access.","更新の許可を取得できませんでした。再接続して許可してください。","Google이 갱신 권한을 주지 않았어요. 다시 연결하고 승인하세요.","Google 未授权续期，请重新连接并允许访问。"],
  cancelled:["การเชื่อมต่อถูกยกเลิกหรือหมดเวลา","Connection cancelled or expired.","接続を中止したか、有効期限が切れました。","연결이 취소되었거나 만료되었어요.","连接已取消或过期。"],
} as const;
export default function Tasks({personalMode,scheduleAvailable}: {personalMode:boolean;scheduleAvailable:boolean}){
  const {label,locale}=useVivianLocale(), [connected,setConnected]=useState(false), [busy,setBusy]=useState(true);
  const [notice,setNotice]=useState<"fail"|"cancelled"|"login"|"denied"|"reconnect"|"retry"|"consent"|null>(null);
  const [rows,setRows]=useState<Task[]|null>(null),[more,setMore]=useState(false);
  const once=useRef(false);
  const run=useCallback(async(action:string)=>{
    setBusy(true);setNotice(null);
    try{
      const token=getAuthToken(); if(!token){setNotice("login");return;}
      if(action==="start" && notifyVivianAndroid("browser-connect"))return;
      const r=await fetch("/api/google/tasks/"+action,{method:"POST",headers:{Authorization:"Bearer "+token},cache:"no-store"});
      if(!r.ok){setRows(null); if(r.status===401 || r.status===404) setConnected(false);
        const code=(await r.json().catch(()=>null))?.code;
        if(code==="reconnect") setConnected(false);
        setNotice(r.status===401?"login":r.status===404?"denied":code==="reconnect"?"reconnect":
          code==="consent"?"consent":action==="read" && r.status===503?"retry":"fail");return;}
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
    <PluginsBackLink/>
    <h1>Google Tasks</h1><p>{label(words.detail)}</p><p>{label(personalMode ? words.personal : words.testing)}</p>
    <p role="status" aria-live="polite">{busy?label(words.wait):notice?label(words[notice]):connected?label(words.ready):null}</p>
    <div className={styles.actions}>
    {notice==="login"?<Link href="/login">{label(words.login)}</Link>:notice!=="denied" && <>
      <button disabled={busy} onClick={()=>void run(connected?"read":"start")}>{label(words[connected?"read":"connect"])}</button>
      {connected && <button disabled={busy} onClick={()=>void run("disconnect")}>{label(words.disconnect)}</button>}
    </>}</div>
    {rows && (rows.length?<ul>{rows.map(t=><li key={t.id}><bdi>{t.title}</bdi>{(t.scheduledDate||t.dueDate)&&<small>{t.scheduledDate||t.dueDate}</small>}</li>)}</ul>:<p>{label(words.empty)}</p>)}
    {connected && scheduleAvailable && <Link href="/integrations/google-tasks/schedule">{locale==="th"?"ตั้งเตือน":"Schedule a reminder"}</Link>}
    {rows && more && <p>{label(words.more)}</p>}
  </main>
}
