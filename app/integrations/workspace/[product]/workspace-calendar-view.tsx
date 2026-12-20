"use client";

import { useVivianLocale } from "@/lib/i18n/client";
import { calendarRanges, shiftCalendarDay, type CalendarRange, type CalendarWindow } from "@/lib/google-workspace-prod/calendar-range";
import styles from "./workspace-calendar-view.module.css";
type Row={id:string;title:string;start?:string;end?:string};

const copy={
  primary:["ปฏิทินหลัก","Primary calendar","メインカレンダー","기본 캘린더","主日历"],
  range:["ช่วงวันที่","Date range","期間","날짜 범위","日期范围"],
  today:["วันนี้","Today","今日","오늘","今天"],
  next7:["7 วันถัดไป","Next 7 days","今後7日間","다음 7일","未来 7 天"],
  next30:["30 วันถัดไป","Next 30 days","今後30日間","다음 30일","未来 30 天"],
  next90:["90 วันถัดไป","Next 90 days","今後90日間","다음 90일","未来 90 天"],
  past30:["30 วันที่ผ่านมา","Previous 30 days","過去30日間","지난 30일","过去 30 天"],
  timeZone:["เขตเวลาของเครื่อง","Device time zone","端末のタイムゾーン","기기 시간대","设备时区"],
  calendarZone:["เขตเวลาของปฏิทิน Google","Google Calendar time zone","Google カレンダーのタイムゾーン","Google 캘린더 시간대","Google 日历时区"],
  empty:["ไม่มีกิจกรรมในปฏิทินหลักช่วงนี้","No events on your primary calendar in this range.","この期間にメインカレンダーの予定はありません。","이 기간에는 기본 캘린더에 일정이 없어요.","这段时间主日历没有活动。"],
  emptyPage:["หน้านี้ไม่มีกิจกรรมที่แสดงได้ แต่ใน Google ยังมีรายการต่อ","There are no visible events on this page, but Google has more results.","このページに表示できる予定はありませんが、Google に続きがあります。","이 페이지엔 볼 일정이 없지만 Google에 더 있어요.","此页没有可显示的活动，但 Google 还有更多结果。"],
  more:["มีรายการเพิ่มใน Google Calendar","More events are available in Google Calendar.","Google カレンダーに続きがあります。","Google 캘린더에 일정이 더 있어요.","Google 日历中还有更多活动。"],
  open:["เปิด Google Calendar","Open Google Calendar","Google カレンダーを開く","Google 캘린더 열기","打开 Google 日历"],
  allDay:["ทั้งวัน","All day","終日","종일","全天"],
} as const;

const dateOnly=/^\d{4}-\d{2}-\d{2}$/;
const dateHasZone=/(?:Z|[+-]\d{2}:\d{2})$/i;
function shortDay(raw:string,locale:string) {
  const date=new Date(raw+"T00:00:00Z");
  return Number.isFinite(date.valueOf())?new Intl.DateTimeFormat(locale,{dateStyle:"medium",timeZone:"UTC"}).format(date):raw;
}
function dateLabel(start:string,end:string,locale:string) {
  return start===end?shortDay(start,locale):shortDay(start,locale)+" – "+shortDay(end,locale);
}
function eventLabel(start:string,end:string|undefined,timeZone:string,locale:string) {
  if(dateOnly.test(start)){
    const validEnd=end && dateOnly.test(end) && end>start && Number.isFinite(Date.parse(end))?shiftCalendarDay(end,-1):start;
    return dateLabel(start,validEnd,locale);
  }
  // The provider normally returns an offset. For a timezone-less wall clock, preserve its
  // named local time as sent rather than treating it as some other browser's host zone.
  const fmt=(value:string)=>{
    const zoned=dateHasZone.test(value),numeric=new Date(zoned?value:value+"Z");
    return Number.isFinite(numeric.valueOf())?new Intl.DateTimeFormat(locale,{
      dateStyle:"medium",timeStyle:"short",timeZone:zoned?timeZone:"UTC",
    }).format(numeric):value;
  };
  return fmt(start)+(end?" – "+fmt(end):"");
}
type Props={
  range:CalendarRange;timeZone:string;calendarWindow:CalendarWindow|null;items:Row[]|null;more:boolean;
  loading:boolean;onRange:(value:CalendarRange)=>void;
};
export default function WorkspaceCalendarView({range,timeZone,calendarWindow,items,more,loading,onRange}:Props) {
  const {label,locale}=useVivianLocale();
  return <section aria-label={label(copy.primary)} className={styles.calendar} aria-busy={loading}>
    <h2>{label(copy.primary)}</h2>
    <fieldset disabled={loading} className={styles.filters}>
      <legend>{label(copy.range)}</legend>
      <div>{calendarRanges.map(preset=><button key={preset} type="button" aria-pressed={range===preset}
        onClick={()=>onRange(preset)}>{label(copy[preset])}</button>)}</div>
    </fieldset>
    <small>{label(copy.timeZone)}: <bdi>{calendarWindow?.timeZone??timeZone}</bdi></small>
    {!loading&&calendarWindow&&items&&<>
      <p className={styles.dates}>{dateLabel(calendarWindow.firstDay,calendarWindow.lastDay,locale)}</p>
      {calendarWindow.calendarTimeZone && calendarWindow.calendarTimeZone!==calendarWindow.timeZone&&
        <small>{label(copy.calendarZone)}: <bdi>{calendarWindow.calendarTimeZone}</bdi></small>}
      {items.length?<ul>{items.map(item=><li key={item.id}><bdi>{item.title}</bdi>
        {item.start&&<small>{dateOnly.test(item.start)?label(copy.allDay)+" · ":""}
          {eventLabel(item.start,item.end,calendarWindow.timeZone,locale)}</small>}</li>)}</ul>:
        <p>{label(more?copy.emptyPage:copy.empty)}</p>}
      {more&&<p>{items.length?label(copy.more)+" ":null}<a href="https://calendar.google.com/calendar/" target="_blank" rel="noreferrer">{label(copy.open)}</a></p>}
    </>}
  </section>;
}
