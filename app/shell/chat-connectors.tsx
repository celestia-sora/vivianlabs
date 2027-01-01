"use client";
import { Drawer } from "@base-ui/react/drawer";
import { ChoiceDrawerContent } from "@/app/components/choice-drawer";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { Cable, X } from "lucide-react";
import { getAuthToken, TOKEN_KEY } from "@/lib/auth/fetch";
import { CONNECTORS, projectConnectorRows, type Connector, type ConnectorIntent, type ConnectorRows } from "@/lib/chat-connectors";
import { useVivianLocale } from "@/lib/i18n/client";
import styles from "./chat-connectors.module.css";

const words = {
  launch:["แอปที่เชื่อม","Google connectors","Google 連携","Google 연결","Google 连接"],
  close:["ปิดผลจาก Google","Close Google results","Google の結果を閉じる","Google 결과 닫기","关闭 Google 结果"],
  privacy:["ดูได้ในหน้านี้เท่านั้น ไม่บันทึกลงแชตหรือส่งให้ AI","Only in this view. Not saved to chat or sent to AI.","この画面だけに表示。チャットに保存せず、AI に送りません。","이 화면에서만 봐요. 채팅에 저장하거나 AI에 보내지 않아요.","仅在此处显示，不保存到聊天，也不发送给 AI。"],
  working:["กำลังเช็ก…","Checking…","確認中…","확인 중…","正在检查…"],
  connected:["เชื่อมแล้ว","Connected","接続済み","연결됨","已连接"],
  connect:["เชื่อมใหม่","Connect","接続する","연결","连接"],
  available:["เปิดแอป","Open connector","連携を開く","연결 열기","打开连接"],
  missing:["ยังไม่ได้เชื่อม","Not connected","未接続","연결 안 됨","未连接"],
  unavailable:["แอปนี้ยังไม่พร้อมในแชตนี้","This connector isn’t available in this chat.","このチャットでは連携を利用できません。","이 채팅에서는 연결을 사용할 수 없어요.","此聊天暂不可使用此连接。"],
  retry:["ยังอ่านไม่ได้ ลองอีกครั้ง","Couldn’t read that. Try again.","読み取れませんでした。もう一度お試しください。","불러오지 못했어요. 다시 시도하세요.","读取失败，请重试。"],
  notDate:["แชตยังอ่านช่วงวันที่นี้ไม่ได้ เปิด Google Calendar เพื่อเลือกช่วงเวลา","This chat can’t read that date range. Open the Calendar connector to choose dates.","この期間はチャットで読めません。カレンダー連携で期間を選択してください。","이 채팅에서는 이 기간을 볼 수 없어요. 캘린더 연결에서 기간을 선택하세요.","此聊天不能读取这个日期范围，请在 Calendar 连接中选择日期。"],
  review:["เปิดหน้าจัดการเพื่อตรวจสอบก่อนสร้างหรือส่ง ยังไม่ได้ทำรายการ","Open the connector to review before creating or sending. Nothing has been done.","連携画面で確認してから作成・送信してください。処理は行っていません。","연결 화면에서 검토한 뒤 생성하거나 보내세요. 아직 실행하지 않았어요.","请前往连接页面审核后再创建或发送。尚未执行任何操作。"],
  empty:["ไม่พบรายการในขอบเขตนี้","Nothing found in this view.","この範囲に項目はありません。","이 범위에 항목이 없어요.","此范围内没有项目。"],
  more:["ยังมีรายการเพิ่มเติมใน Google","More items are available in Google.","他の項目は Google でご確認ください。","Google에 항목이 더 있어요.","Google 中还有更多项目。"],
  taskScope:["งานที่ยังไม่เสร็จในรายการหลัก สูงสุด 5 งาน","Up to 5 open tasks from your default list.","既定リストの未完了タスク（最大5件）。","기본 목록의 미완료 작업 최대 5개.","默认列表中最多 5 项未完成任务。"],
  gmailScope:["หัวข้อเมลในกล่องขาเข้า 7 วันที่ผ่านมา สูงสุด 5 รายการ","Up to 5 inbox subjects from the past 7 days.","過去7日間の受信トレイの件名（最大5件）。","지난 7일간 받은편지함 제목 최대 5개.","最近 7 天收件箱中的最多 5 个邮件主题。"],
} as const;
type CalendarWindow = { firstDay:string; lastDay:string; timeZone:string };
type Status = "connected" | "missing" | "unknown";
type View = {stage:"loading"|"unavailable"|"retry"|"manage"|"missing"|"notDate";product?:Connector}
  | {stage:"choose";statuses:Partial<Record<Connector,Status>>}
  | {stage:"results";product:Connector;data:ConnectorRows;calendar?:CalendarWindow};
function record(input:unknown): Record<string,unknown>|null {
  return input && typeof input==="object" && !Array.isArray(input) ? input as Record<string,unknown> : null;
}
function browserZone() {
  const zone=Intl.DateTimeFormat().resolvedOptions().timeZone;
  return typeof zone==="string" && zone.length<=100 ? zone : "UTC";
}
function checkedWindow(value:unknown, zone:string, range:string): CalendarWindow|null {
  const w=record(value);
  const isDay=(v:unknown):v is string=>typeof v==="string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && Number.isFinite(Date.parse(v));
  if (!w || w.calendar!=="primary" || w.range!==range || w.timeZone!==zone || !isDay(w.firstDay) || !isDay(w.lastDay)) return null;
  const days=(Date.parse(w.lastDay)-Date.parse(w.firstDay))/86400000;
  if (days!==(range==="today"?0:6)) return null;
  return {firstDay:w.firstDay,lastDay:w.lastDay,timeZone:zone};
}
export function ChatConnectorButton({onClick,disabled}:{onClick:()=>void;disabled:boolean}) {
  const {label}=useVivianLocale();
  return <button type="button" disabled={disabled} className={styles.launch} onClick={onClick}><Cable size={15} aria-hidden="true"/>{label(words.launch)}</button>;
}
export function ChatConnectorPane({intent,eligible,onClose}:{intent:ConnectorIntent;eligible:readonly Connector[];onClose:()=>void}) {
  const {label}=useVivianLocale();
  const [view,setView]=useState<View>({stage:"loading"});
  const requestRef=useRef<AbortController|null>(null);
  const last=useRef<ConnectorIntent>(intent);
  const execute=useCallback(async(target:ConnectorIntent)=>{
    last.current=target;
    requestRef.current?.abort();
    const token=getAuthToken();
    if (!token || !eligible.length || ("product" in target && !eligible.includes(target.product))) {setView({stage:"unavailable"});return;}
    if(target.kind==="manage"){setView({stage:"manage",product:target.product});return;}
    if(target.kind==="calendar-date" && (target.window==="tomorrow" || target.window==="week")){
      setView({stage:"notDate",product:"calendar"});return;
    }
    const abort=new AbortController();
    requestRef.current=abort;
    setView({stage:"loading","product":"product" in target ? target.product : undefined});
    const call=async(product:Connector, action:"status"|"read", input?:{range:string;timeZone:string})=>{
      const response=await fetch(CONNECTORS[product].endpoint+"/"+action,{
        method:"POST",headers:{Authorization:"Bearer "+token,...(input?{"Content-Type":"application/json"}:{})},
        ...(input?{body:JSON.stringify(input)}:{}),signal:AbortSignal.any([abort.signal,AbortSignal.timeout(28_000)]),
        credentials:"same-origin",cache:"no-store",redirect:"error",
      });
      return {status:response.status,data:record(await response.json().catch(()=>null))};
    };
    const apply=(next:View)=>{if(requestRef.current===abort && !abort.signal.aborted && getAuthToken()===token)setView(next);};
    try{
      if(target.kind==="choose"){
        const statuses=await Promise.all(eligible.map(async product=>{
          try{
            const r=await call(product,"status");
            return [product,r.status===200 && typeof r.data?.connected==="boolean" ? (r.data.connected?"connected":"missing"):"unknown"] as const;
          }catch{return [product,"unknown"] as const;}
        }));
        apply({stage:"choose",statuses:Object.fromEntries(statuses)});
        return;
      }
      const product=target.product;
      let params:{range:string;timeZone:string}|undefined;
      if(product==="calendar"){
        const r=await call(product,"status");
        if(r.status!==200 || typeof r.data?.connected!=="boolean"){apply({stage:r.status===404?"unavailable":"retry",product});return;}
        if(!r.data.connected){apply({stage:"missing",product});return;}
        if(r.data.calendarRange!==true){apply({stage:"notDate",product});return;}
        const range=target.kind==="calendar-date"&&(target.window==="today"||target.window==="afterToday7")?target.window:"next7";
        params={range,timeZone:browserZone()};
      }
      const r=await call(product,"read",params);
      if(r.status!==200){
        const code=r.data?.code;
        apply({stage:r.status===404 || r.status===401?"unavailable":code==="reconnect" || r.data?.connected===false?"missing":"retry",product});
        return;
      }
      const calendar=params?checkedWindow(r.data?.calendarWindow,params.timeZone,params.range):null;
      const result=projectConnectorRows(product,r.data);
      if(!result || (params&&!calendar)){apply({stage:"retry",product});return;}
      apply({stage:"results",product,data:result,...(calendar?{calendar}:{})});
    }catch{apply({stage:"retry","product":"product" in target ? target.product : undefined});}
  },[eligible]);
  // Preserve only within this pane, even when the browser restores a page from bfcache.
  useEffect(()=>{
    let live=true;
    queueMicrotask(()=>{if(live) void execute(intent);});
    const hide=()=>{if(document.visibilityState==="hidden"){requestRef.current?.abort();onClose();}};
    const storage=(event:StorageEvent)=>{if(event.key===TOKEN_KEY || event.key===null){requestRef.current?.abort();onClose();}};
    window.addEventListener("pagehide",onClose);
    window.addEventListener("storage",storage);
    document.addEventListener("visibilitychange",hide);
    return ()=>{live=false;requestRef.current?.abort();window.removeEventListener("pagehide",onClose);window.removeEventListener("storage",storage);document.removeEventListener("visibilitychange",hide);};
  },[execute,intent,onClose]);
  const product="product" in view?view.product:undefined;
  const title=product?CONNECTORS[product].name:label(words.launch);
  if (view.stage === "choose") return (
    <Drawer.Root open onOpenChange={open => { if (!open) onClose(); }}>
      <ChoiceDrawerContent title={title}>
        <div className="vivian-drawer-list" data-chat-connector-panel>
          {eligible.map(key => {
            const status = view.statuses[key];
            const content = <span>
              {CONNECTORS[key].name} · {label(words[status === "connected" ? "connected" : status === "missing" ? "missing" : "available"])}
            </span>;
            return status === "missing"
              ? <Link key={key} className="vivian-drawer-option" href={CONNECTORS[key].page}>{content}{label(words.connect)}</Link>
              : <button key={key} type="button" className="vivian-drawer-option" onClick={() => void execute({ kind: "read", product: key })}>{content}</button>;
          })}
        </div>
      </ChoiceDrawerContent>
    </Drawer.Root>
  );
  return <section className={styles.pane} aria-label={title} aria-live="polite" data-chat-connector-panel>
    <div className={styles.head}><strong><Cable size={16} aria-hidden="true"/>{title}</strong><button type="button" onClick={onClose} aria-label={label(words.close)}><X size={18}/></button></div>
    {view.stage==="results" ? <>
      <p>{view.product==="tasks"?label(words.taskScope):view.product==="gmail"?label(words.gmailScope):
        <bdi>{view.calendar?.firstDay}{view.calendar?.firstDay!==view.calendar?.lastDay?" – "+view.calendar?.lastDay:""} · {view.calendar?.timeZone}</bdi>}</p>
      {view.data.rows.length?<ul className={styles.rows}>{view.data.rows.map((row,index)=><li key={index}><bdi>{row.title}</bdi>{row.date&&<small>{row.date}</small>}</li>)}</ul>:<p>{label(words.empty)}</p>}
      {view.data.more&&<p>{label(words.more)}</p>}
    </> : <p>{label(words[view.stage==="loading"?"working":view.stage==="manage"?"review":view.stage])}</p>}
    <div className={styles.links}>
      {product && view.stage!=="loading" && view.stage!=="unavailable" && <Link href={CONNECTORS[product].page}>{label(words[view.stage==="missing"?"connect":"available"])}</Link>}
      {view.stage==="retry" && <button type="button" onClick={()=>void execute(last.current)}>{label(words.retry)}</button>}
    </div>
    <p className={styles.privacy}>{label(words.privacy)}</p>
  </section>;
}
