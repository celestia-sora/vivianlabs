"use client";

import Link from "next/link";
import { ChevronRight,Plug } from "lucide-react";
import { useVivianLocale } from "@/lib/i18n/client";
import { PLUGINS_LABEL } from "@/lib/i18n/plugins";
import { PLUGINS_PATH } from "@/lib/plugins/directory";

export function PluginsEntry({variant}:{variant:"settings"|"card"}){
  const {label}=useVivianLocale();
  const title=label(PLUGINS_LABEL);
  if(variant==="card"){
    return <Link href={PLUGINS_PATH} prefetch={false} className="vs-card vs-card-plugins">
      <span className="vs-card-label">{title}</span>
      <span className="vs-card-icon"><Plug size={20} strokeWidth={2.15} aria-hidden="true"/></span>
    </Link>;
  }
  return <Link href={PLUGINS_PATH} prefetch={false} className="tahoe-row is-interactive">
    <span className="tahoe-row-icon"><Plug size={17} strokeWidth={1.85} aria-hidden="true"/></span>
    <span className="tahoe-row-copy"><strong>{title}</strong></span>
    <span className="tahoe-row-control"><ChevronRight size={16} aria-hidden="true"/></span>
  </Link>;
}

export function PluginsBackLink(){
  const {label}=useVivianLocale();
  return <Link href={PLUGINS_PATH} prefetch={false}><span aria-hidden="true">‹ </span>{label(PLUGINS_LABEL)}</Link>;
}
