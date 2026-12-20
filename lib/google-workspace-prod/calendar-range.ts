export const calendarRanges=["today","next7","next30","next90","past30"] as const;
export type CalendarRange=typeof calendarRanges[number] | "afterToday7";
export const defaultCalendarRange:CalendarRange="next30";
export type CalendarSelection={range:CalendarRange;timeZone:string};
export type CalendarWindow=CalendarSelection&{
  calendar:"primary";firstDay:string;lastDay:string;startTime:string;endTime:string;calendarTimeZone?:string;
};
const FALLBACK:CalendarSelection={range:defaultCalendarRange,timeZone:"UTC"};
const DAYS:Record<CalendarRange,number>={today:1,next7:7,afterToday7:7,next30:30,next90:90,past30:30};
const MAX_BODY=512;
export function normalizeCalendarZone(zone:unknown):string|null {
  if(typeof zone!=="string" || zone.length>64 || !/^(?:UTC|GMT|[A-Za-z][A-Za-z0-9_+-]*(?:\/[A-Za-z0-9_+-]+)+)$/.test(zone))return null;
  try{return new Intl.DateTimeFormat("en",{timeZone:zone}).resolvedOptions().timeZone;}catch{return null;}
}
export function calendarSelection(value:unknown):CalendarSelection|null {
  if(!value || typeof value!=="object" || Array.isArray(value) ||
     Object.keys(value).some(k=>k!=="range" && k!=="timeZone"))return null;
  const {range=defaultCalendarRange,timeZone=FALLBACK.timeZone}=value as Record<string,unknown>;
  const zone=normalizeCalendarZone(timeZone);
  if(!zone || typeof range!=="string" || (range!=="afterToday7" && !calendarRanges.some(r=>r===range)))return null;
  return {range:range as CalendarRange,timeZone:zone};
}
export async function readCalendarSelection(request:Request):Promise<CalendarSelection|null> {
  if(!request.body)return request.headers.has("content-type")?null:FALLBACK;
  if(request.headers.get("content-type")?.split(";")[0]!=="application/json" || Number(request.headers.get("content-length"))>MAX_BODY)return null;
  const reader=request.body.getReader(),decoder=new TextDecoder("utf-8",{fatal:true});
  let body="",bytes=0;
  try{
    for(;;){
      const frame=await reader.read();
      if(frame.done)break;
      bytes+=frame.value.byteLength;
      if(bytes>MAX_BODY){void reader.cancel().catch(()=>undefined);return null;}
      body+=decoder.decode(frame.value,{stream:true});
    }
    return calendarSelection(JSON.parse(body+decoder.decode()));
  }catch{return null;}
}
export function shiftCalendarDay(day:string,count:number):string {
  const d=new Date(day+"T00:00:00.000Z");
  d.setUTCDate(d.getUTCDate()+count);
  return d.toISOString().slice(0,10);
}
export function buildCalendarWindow(selection:CalendarSelection=FALLBACK,now:Date=new Date()):CalendarWindow|null {
  const valid=calendarSelection(selection);
  if(!valid || !Number.isFinite(now.valueOf()))return null;
  const {range,timeZone}=valid;
  const values=new Intl.DateTimeFormat("en",{year:"numeric",month:"2-digit",day:"2-digit",timeZone,calendar:"iso8601",numberingSystem:"latn"})
    .formatToParts(now);
  const parts=Object.fromEntries(values.map(x=>[x.type,x.value]));
  const current=parts.year+"-"+parts.month+"-"+parts.day;
  const past=range==="past30";
  const firstDay=past?shiftCalendarDay(current,-DAYS[range]):range==="afterToday7"?shiftCalendarDay(current,1):current;
  const before=past?current:shiftCalendarDay(firstDay,DAYS[range]);
  // Google resolves local wall-clock bounds in the chosen IANA zone. Arithmetic is on
  // calendar days, not a constant millisecond epoch, so the inclusive dates do not drift at DST.
  return {calendar:"primary",range,timeZone,firstDay,lastDay:shiftCalendarDay(before,-1),
    startTime:firstDay+"T00:00:00",endTime:before+"T00:00:00"};
}
