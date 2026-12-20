"use client";

import Link from "next/link";
import { useCallback,useEffect,useRef,useState } from "react";
import { getAuthToken } from "@/lib/auth/fetch";
import { useVivianLocale } from "@/lib/i18n/client";
import { SERVICES,type Product } from "@/lib/google-workspace-prod/services";
import styles from "../../google-tasks/tasks.module.css";
import WorkspaceWrite from "./workspace-write";
import GmailSend from "./gmail-send";

type Row={id:string;title:string;date?:string;start?:string;end?:string};
type Notice="busy"|"cancelled"|"denied"|"fail"|"login"|"reconnect";
const labels={
  back:["‹ เพิ่มเติม","‹ More","‹ その他","‹ 더보기","‹ 更多"],
  calendar:["ดูปฏิทินหลักของคุณ 7 วันข้างหน้า ครั้งละไม่เกิน 5 อีเวนต์ อ่านอย่างเดียว","See up to five events on your primary calendar in the next seven days. Read-only.","今後7日間のメインカレンダーから最大5件を表示します。読み取り専用です。","앞으로 7일 동안 기본 캘린더 일정 최대 5개를 보여줘요. 읽기 전용이에요.","只读查看主日历未来七天的最多五个活动。"],
  gmail:["ดูหัวข้ออีเมลล่าสุดในกล่องเข้า 7 วัน ไม่อ่านเนื้อหา ไม่ส่งเข้าแชต","See recent inbox subjects from the last seven days. No message bodies or model access.","過去7日間の受信トレイの件名を表示します。本文は読まず、モデルには渡しません。","최근 7일 받은편지함의 제목만 보여줘요. 본문을 읽거나 모델에 보내지 않아요.","查看过去七天收件箱主题。不读取正文，也不传给模型。"],
  connect:["เชื่อมบัญชี Google","Connect Google account","Google アカウントを接続","Google 계정 연결","连接 Google 账号"],
  read:["โหลดใหม่","Refresh","更新","새로고침","刷新"],
  disconnect:["ยกเลิกการเชื่อมใน Vivian","Disconnect in Vivian","Vivian で接続を解除","Vivian 연결 해제","在 Vivian 中断开连接"],
  ready:["เชื่อมแล้ว · อ่านอย่างเดียว","Connected · read-only","接続済み · 読み取り専用","연결됨 · 읽기 전용","已连接 · 只读"],
  empty:["ไม่มีรายการในช่วงนี้","Nothing in this range.","この期間の項目はありません。","이 기간에는 항목이 없어요.","此时段没有项目。"],
  more:["ยังมีรายการอื่นใน Google","More items are available in Google.","Google には他の項目があります。","Google에 더 많은 항목이 있어요.","Google 中还有更多项目。"],
  working:["รอสักครู่…","One moment…","処理中…","잠시만요…","请稍候…"],
  login:["เข้าสู่ระบบ Vivian ก่อน","Sign in to Vivian first","Vivian にログイン","Vivian에 먼저 로그인","请先登录 Vivian"],
  denied:["บัญชีนี้ยังใช้ฟีเจอร์ทดสอบไม่ได้","This pilot is not available for this account.","このアカウントでは利用できません。","이 계정에서는 미리보기를 사용할 수 없어요.","此账号暂无试用权限。"],
  fail:["ยังโหลดไม่ได้ ลองอีกครั้ง","Couldn’t load. Try again.","読み込めませんでした。再試行してください。","불러오지 못했어요. 다시 시도해 주세요.","无法加载，请重试。"],
  reconnect:["Google ต้องให้เชื่อมใหม่","Google needs you to reconnect.","Google に再接続してください。","Google에 다시 연결해 주세요.","请重新连接 Google。"],
  busy:["Google กำลังต่ออายุการเชื่อม ลองโหลดใหม่อีกครั้ง","Google access is renewing. Try refreshing in a moment.","Google の接続を更新中です。少し待ってから更新してください。","Google 연결을 갱신 중이에요. 잠시 후 다시 시도해 주세요.","Google 正在续期，请稍后刷新。"],
  cancelled:["การเชื่อมถูกยกเลิกหรือหมดเวลา","Connection cancelled or expired.","接続がキャンセルされたか、期限が切れました。","연결이 취소되었거나 만료됐어요.","连接已取消或过期。"],
} as const;
export default function WorkspaceProductPage({product}:{product:Product}) {
  const {label}=useVivianLocale();
  const service=SERVICES[product];
  const [connected,setConnected]=useState(false),[working,setWorking]=useState(true);
  const [notice,setNotice]=useState<Notice|null>(null),[items,setItems]=useState<Row[]|null>(null),[more,setMore]=useState(false);
  const run=useCallback(async(action:"status"|"start"|"finish"|"read"|"disconnect")=>{
    setNotice(null);setWorking(true);
    try {
      const token=getAuthToken();if(!token){setNotice("login");return;}
      const fetchState=async(next:string)=>fetch("/api/google/workspace/"+product+"/"+next,{
        method:"POST",headers:{Authorization:"Bearer "+token},cache:"no-store",redirect:"error",
        signal:AbortSignal.timeout(40_000),
      });
      let response=await fetchState(action);
      let data=await response.json();
      if(action==="start" && response.ok) {
        const url=new URL(data.url);
        if(url.origin!=="https://accounts.google.com" || url.pathname!=="/o/oauth2/v2/auth") throw Error("unexpected consent destination");
        window.location.assign(url.href);return;
      }
      if(response.ok && data.connected===true && (action==="finish"||action==="status")) {
        setConnected(true);
        response=await fetchState("read");data=await response.json();
      }
      if(!response.ok) {
        setItems(null);setMore(false);
        if(response.status===401||response.status===404||data.code==="reconnect") setConnected(false);
        setNotice(response.status===401?"login":response.status===404?"denied":data.code==="reconnect"?"reconnect":data.code==="busy"?"busy":"fail");
        return;
      }
      setConnected(data.connected===true);setItems(Array.isArray(data.items)?data.items:null);setMore(data.moreAvailable===true);
    }catch{setItems(null);setNotice("fail");}
    finally{setWorking(false);}
  },[product]);
  const once=useRef(false);
  useEffect(()=>{
    if(once.current)return;once.current=true;
    const oauth=new URL(window.location.href).searchParams.get("oauth");
    if(oauth && oauth!=="write-finish" && oauth!=="send-finish")history.replaceState(null,"",service.page);
    queueMicrotask(()=>{
      if(oauth==="cancelled"){setNotice("cancelled");setWorking(false);}else void run(oauth==="finish"?"finish":"status");
    });
  },[run,service.page]);
  return <main className={styles.main}>
    <Link href="/more">{label(labels.back)}</Link>
    <h1>{service.name}</h1><p>{label(labels[product])}</p>
    <p role="status">{working?label(labels.working):notice?label(labels[notice]):connected?label(labels.ready):null}</p>
    <div className={styles.actions}>
      {notice==="login"?<Link href="/login">{label(labels.login)}</Link>:notice!=="denied"&&<>
        <button type="button" disabled={working} onClick={()=>void run(connected?"read":"start")}>{label(connected?labels.read:labels.connect)}</button>
        {connected&&<button type="button" disabled={working} onClick={()=>void run("disconnect")}>{label(labels.disconnect)}</button>}
      </>}
    </div>
    {items?.length?<ul>{items.map((item)=><li key={item.id}><bdi>{item.title}</bdi>
      {(item.start??item.date)&&<small>{item.start??item.date}{item.end?" · "+item.end:""}</small>}</li>)}</ul>:items&&<p>{label(labels.empty)}</p>}
    {items&&more&&<p>{label(labels.more)}</p>}
    <WorkspaceWrite product={product} events={items??[]} onEventSaved={()=>void run("read")}/>
    {product==="gmail"&&<GmailSend/>}
  </main>;
}
