"use client";

import { useEffect, useState } from "react";
import { ChevronRight, RefreshCw } from "lucide-react";
import { useVivianLocale } from "@/lib/i18n/client";
import { hasVivianAndroid, notifyVivianAndroid } from "@/lib/vivian-android";
const caption = ["เช็กอัปเดตแอป","Check for app updates","アプリの更新を確認","앱 업데이트 확인","检查应用更新"] as const;

export function AndroidUpdateEntry() {
  const [available,setAvailable]=useState(false);
  const {label}=useVivianLocale();
  useEffect(()=>{queueMicrotask(()=>setAvailable(hasVivianAndroid()));},[]);
  if(!available)return null;
  return <button type="button" className="tahoe-row is-interactive" onClick={()=>{try{notifyVivianAndroid("app-update");}catch{/* Android owns update status UI. */}}}>
    <span className="tahoe-row-icon"><RefreshCw size={17} strokeWidth={1.85} aria-hidden="true"/></span>
    <span className="tahoe-row-copy"><strong>{label(caption)}</strong></span>
    <span className="tahoe-row-control"><ChevronRight size={16} aria-hidden="true"/></span>
  </button>;
}
