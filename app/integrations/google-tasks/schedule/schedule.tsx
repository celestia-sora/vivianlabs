"use client";

import Link from "next/link";
import { useCallback,useEffect,useRef,useState } from "react";
import { getAuthToken } from "@/lib/auth/fetch";
import { notifyVivianAndroid } from "@/lib/vivian-android";
import { useVivianLocale } from "@/lib/i18n/client";
import { TaskEditor, type Row } from "./task-editor";
import styles from "../tasks.module.css";

const base="/api/google/tasks/write/";
type Notice="reconnect"|"login"|"denied"|"failed"|"cancelled"|"connect-read-first";
export function ScheduleTasks({personal}:{personal:boolean}){
  const {locale}=useVivianLocale(), th=locale==="th";
  const [connected,setConnected]=useState(false), [busy,setBusy]=useState(true);
  const [notice,setNotice]=useState<Notice|null>(null), [tasks,setTasks]=useState<Row[]|null>(null);
  const once=useRef(false);
  const run=useCallback(async(action:string)=>{
    setBusy(true);setNotice(null);
    try {
      const token=getAuthToken();
      if(!token){setNotice("login");return;}
      if(action==="start" && notifyVivianAndroid("browser-connect"))return;
      const r=await fetch(base+action,{method:"POST",cache:"no-store",headers:{Authorization:"Bearer "+token},redirect:"error"});
      const data=await r.json();
      if(!r.ok){
        if(data.code==="reconnect"||r.status===401||r.status===404){setConnected(false);setTasks(null);}
        if(data.code==="reconnect"){setNotice("reconnect");return;}
        setNotice(data.code==="connect-read-first"?"connect-read-first":r.status===401?"login":r.status===404?"denied":"failed");return;
      }
      if(action==="start"){
        const url=new URL(data.url);
        if(url.origin!=="https://accounts.google.com"||url.pathname!=="/o/oauth2/v2/auth")throw Error();
        window.location.assign(url.href);return;
      }
      setConnected(data.connected===true);
      setTasks(action==="read"&&Array.isArray(data.tasks)?data.tasks:null);
    }catch{setNotice("failed");}
    finally{setBusy(false);}
  },[]);
  useEffect(()=>{
    if(once.current)return;once.current=true;
    const oauth=new URL(location.href).searchParams.get("oauth");
    if(oauth)history.replaceState(null,"","/integrations/google-tasks/schedule");
    queueMicrotask(()=>{
      if(oauth==="cancelled"){setNotice("cancelled");setBusy(false);return;}
      void run(oauth==="finish"?"finish":"status");
    });
  },[run]);
  const notices={
    reconnect:th?"สิทธิ์ตั้งเตือนหมดอายุหรือถูกยกเลิก เชื่อมอีกครั้งได้":"Scheduling expired or was revoked. Connect again to continue.",
    login:th?"เข้าสู่ระบบ Vivian ก่อน":"Sign in to Vivian first.",
    denied:th?"บัญชีนี้ยังไม่เปิดให้ตั้งเตือน":"Scheduling isn’t enabled for this account.",
    failed:th?"เชื่อมต่อไม่สำเร็จ ลองอีกครั้ง":"Couldn’t connect. Try again.",
    cancelled:th?"ยังไม่ได้ให้สิทธิ์ตั้งเตือน":"Scheduling access wasn’t granted.",
    "connect-read-first":th?"เชื่อม Google Tasks แบบอ่านอย่างเดียวก่อน แล้วค่อยให้สิทธิ์ตั้งเตือน":"Connect Google Tasks read-only first, then grant scheduling access.",
  };
  return <main className={styles.main}>
    <Link href="/integrations/google-tasks">{th?"‹ Google Tasks":"‹ Google Tasks"}</Link>
    <h1>{th?"เตือนด้วย Google Tasks":"Google Tasks reminders"}</h1>
    <p>{th?"การเชื่อมหลักยังอ่านอย่างเดียว ถ้าเปิดสิทธิ์เพิ่ม Vivian จะสร้างงานใหม่หรือนัดเวลาใหม่เฉพาะรายการที่กดยืนยัน ไม่ลบงาน ไม่แก้กำหนดส่ง และไม่ส่งงานเข้าแชต":"The main connection stays read-only. If you grant separate scheduling access, Vivian only creates or reschedules tasks you confirm. It does not delete tasks, change deadlines or send your tasks to chat."}</p>
    <p role="status">{busy?th?"รอสักครู่…":"One moment…":notice?notices[notice]:connected?th?`ตั้งเตือนได้ · ต่ออายุให้เมื่อใช้งาน สูงสุด ${personal?90:7} วัน`:`Scheduling enabled · renews when you use it; up to ${personal?90:7} days`:null}</p>
    <div className={styles.actions}>
      {notice==="login"?<Link href="/login">{th?"เข้าสู่ระบบ":"Sign in"}</Link>:notice!=="denied"&&<>
        {!connected&&<button disabled={busy} onClick={()=>void run("start")}>{th?"อนุญาตให้ตั้งเตือน":"Allow scheduling"}</button>}
        {connected&&<><button disabled={busy} onClick={()=>void run("read")}>{th?"โหลดงานสำหรับตั้งเตือน":"Load tasks for scheduling"}</button>
          <button disabled={busy} onClick={()=>void run("disconnect")}>{th?"ปิดสิทธิ์ตั้งเตือน":"Disconnect scheduling"}</button></>}
      </>}
    </div>
    {connected&&tasks&&<TaskEditor tasks={tasks} onSaved={row=>setTasks(old=>[row,...(old??[]).filter(x=>x.id!==row.id)].slice(0,5))}/>}
  </main>;
}
