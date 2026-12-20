"use client";

import { useCallback,useEffect,useRef,useState } from "react";
import Link from "next/link";
import { ArrowLeft,CalendarDays,ChevronRight,ListTodo,Mail,RotateCw } from "lucide-react";
import { getAuthToken } from "@/lib/auth/fetch";
import { useVivianLocale } from "@/lib/i18n/client";
import { PLUGINS_LABEL,PLUGIN_LABELS as words } from "@/lib/i18n/plugins";
import { GOOGLE_MCP_TOOLS,SETTINGS_PATH,loadPluginDirectory,type Connection,type DirectorySnapshot } from "@/lib/plugins/directory";
import styles from "./plugins.module.css";

const icons={tasks:ListTodo,calendar:CalendarDays,gmail:Mail};

export default function Plugins(){
  const {label}=useVivianLocale();
  const [result,setResult]=useState<DirectorySnapshot|null>(null);
  const running=useRef<AbortController>(null);
  const load=useCallback(async()=>{
    running.current?.abort();
    const current=new AbortController();
    running.current=current;
    setResult(null);
    const token=getAuthToken(),next=await loadPluginDirectory(token,fetch,current.signal);
    if(current.signal.aborted)return;
    const refreshed=getAuthToken();
    setResult(refreshed===token?next:{kind:refreshed?"error":"sign-in",tools:[],partial:false});
  },[]);
  useEffect(()=>{
    let active=true;
    queueMicrotask(()=>{if(active)void load();});
    return ()=>{active=false;running.current?.abort();};
  },[load]);
  const badge=(state:Connection)=><span className={styles.status} data-state={state}>
    <span aria-hidden="true"/>{label(state==="connected"?words.connected:words.notConnected)}
  </span>;
  return <main className={styles.pane} tabIndex={0} aria-labelledby="plugins-title">
    <div className={styles.page}>
    <Link href={SETTINGS_PATH} className={styles.back} prefetch={false}>
      <ArrowLeft size={18} aria-hidden="true"/>{label(words.settings)}
    </Link>
    <h1 id="plugins-title">{label(PLUGINS_LABEL)}</h1>
    <p className={styles.intro}>{label(words.intro)}</p>
    <section aria-labelledby="mcp-tools" aria-busy={!result}>
      <div className={styles.sectionHeader}>
        <h2 id="mcp-tools">{label(words.tools)}</h2>
        {result?.kind!=="sign-in"&&<button type="button" className={styles.refresh} onClick={()=>void load()} disabled={!result}>
          <RotateCw size={16} aria-hidden="true"/>{label(words.refresh)}
        </button>}
      </div>
      {!result&&<p role="status" className={styles.notice}>{label(words.checking)}</p>}
      {result?.kind==="sign-in"&&<div className={styles.notice}><p>{label(words.login)}</p><Link href="/login">{label(words.signIn)}</Link></div>}
      {result?.kind==="empty"&&<p role="status" className={styles.notice}>{label(words.empty)}</p>}
      {result?.kind==="error"&&<p role="alert" className={styles.notice}>{label(words.error)}</p>}
      {result?.kind==="ready"&&<>
        {result.partial&&<p role="status" className={styles.notice}>{label(words.partial)}</p>}
        <ul className={styles.cards}>{result.tools.map(({id,state,permissions})=>{
          const tool=GOOGLE_MCP_TOOLS[id],ToolIcon=icons[id];
          return <li key={id} className={styles.card}>
            <Link href={tool.href} className={styles.tool} prefetch={false}>
              <span className={styles.icon} data-tool={id}><ToolIcon size={21} aria-hidden="true"/></span>
              <span className={styles.toolCopy}><strong>{tool.name}</strong><span>{label(words[id])}</span></span>
              <span className={styles.toolMeta}>{badge(state)}<small>{label(words.read)}</small></span>
              <ChevronRight size={17} aria-hidden="true" className={styles.chevron}/>
            </Link>
            {permissions.length>0&&<div className={styles.permissions}>
              <p>{label(words.permissions)}</p>
              <ul>{permissions.map(p=>{
                const destination=tool.permissions.find(x=>x.id===p.id)?.href;
                return destination?<li key={p.id}>
                  <Link href={destination} className={styles.permission} prefetch={false}>
                    <span>{label(words[p.id])}</span>{badge(p.state)}
                    <ChevronRight size={15} aria-hidden="true" className={styles.chevron}/>
                  </Link>
                </li>:null;
              })}</ul>
            </div>}
          </li>;
        })}</ul>
      </>}
    </section>
    </div>
  </main>;
}
