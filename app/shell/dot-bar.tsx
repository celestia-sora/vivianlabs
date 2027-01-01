"use client";

import { Drawer } from "@base-ui/react/drawer";
import { ChoiceDrawerContent } from "@/app/components/choice-drawer";
import Link from "next/link";
import { useMemo, useState } from "react";
import { Tags, X } from "lucide-react";
import { authFetch } from "@/lib/auth/fetch";
import { cleanTopic, dotHighlights, type DotRow, type buildDots } from "@/lib/dots";
import { useVivianLocale } from "@/lib/i18n/client";
import { CHAT_MESSAGES } from "@/lib/i18n/chat";
import styles from "./dots.module.css";

type Index = ReturnType<typeof buildDots>;

export function DotBar({ index, focus, choose, disabled }: {
  index: Index; focus: string | null;
  choose: (topic: string | null) => void; disabled: boolean;
}) {
  const { t } = useVivianLocale(CHAT_MESSAGES);
  const [graph, setGraph] = useState(false);
  const [query, setQuery] = useState("");
  const summary = useMemo(() => focus ? dotHighlights(index.rows, focus) : null, [index, focus]);
  const current = focus ? index.topics.get(focus) : null;
  const names = [...index.topics.keys()].reverse();
  const chip = (topic: string) => <button key={topic} disabled={disabled}
    aria-pressed={topic === focus} onClick={() => { choose(topic); setGraph(false); }}>
    {topic} <small>{index.topics.get(topic)?.count}</small>
  </button>;
  return <section className={styles.bar} aria-label="Dots">
    <div className={styles.strip}>
      <button aria-pressed={!focus} onClick={() => { choose(null); setGraph(false); }}>
        {t("Timeline")}
      </button>
      <Drawer.Root open={graph} onOpenChange={setGraph}>
        <Drawer.Trigger type="button" disabled={disabled}>Dots +</Drawer.Trigger>
        <ChoiceDrawerContent title="Dots">
          <div className={styles.graph}>
            <div className={styles.tools}>
              <input type="search" placeholder={t("Find topic")} aria-label={t("Find topic")}
                value={query} onChange={event => setQuery(event.target.value)} />
              <Link href="/setting?panel=memories">{t("Memory inspector")}</Link>
            </div>
            {!names.length && <p>{t("Dot hint")}</p>}
            <div className="vivian-drawer-list">
              {names.filter(name => name.toLowerCase().includes(query.trim().toLowerCase())).map(topic => (
                <Drawer.Close type="button" key={topic} className="vivian-drawer-option" aria-current={focus === topic || undefined}
                  onClick={() => choose(topic)}>
                  <span>{topic}{index.topics.get(topic)?.related.size ? (
                    <small className={styles.related}>{[...index.topics.get(topic)!.related].join(" · ")}</small>
                  ) : null}</span><small>{index.topics.get(topic)?.count}</small>
                </Drawer.Close>
              ))}
            </div>
          </div>
        </ChoiceDrawerContent>
      </Drawer.Root>
      {focus && chip(focus)}
      {names.filter(name => name !== focus).slice(0, 10).map(chip)}
    </div>
    {current && summary && <details key={focus} className={styles.overview}>
      <summary>{t("Episodes")} · {summary.episodes} — {current.latest}</summary>
      <div className={styles.detail}>

      {[...current.related].slice(0, 3).map(chip)}
      </div>
      {summary.decisions.length > 0 && <strong>{t("Decisions")}</strong>}
      {summary.decisions.map(text => <p key={text}>{text}</p>)}
      {summary.tasks.length > 0 && <strong>{t("Tasks mentioned")}</strong>}
      {summary.tasks.map(text => <p key={text}>{text}</p>)}
    </details>}
  </section>;
}

export function DotEditor({ row, onSave, disabled }: {
  row: DotRow; onSave: (source: string, id: string, dots: DotRow["segments"]) => void; disabled: boolean;
}) {
  const { t } = useVivianLocale(CHAT_MESSAGES);
  const [draft, setDraft] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const [saving, setSaving] = useState(false);
  async function save() {
    if (draft === null || !row.message.id || saving) return;
    const topics = [...new Set(draft.split(",").map(value => value.trim()).filter(Boolean).map(cleanTopic))];
    if (topics.length > 6 || topics.includes("")) return setNotice(t("Invalid dots"));
    const dots = topics.map(topic => ({
      topic, quote: row.segments.find(s => s.topic.toLowerCase() === topic.toLowerCase())?.quote ?? row.message.text.slice(0, 320),
    }));
    setSaving(true);
    try {
      const response = await authFetch("/api/conversations", { method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: row.source, messageId: row.message.id, topics, dots }) });
      if (!response.ok) throw new Error();
      const result = await response.json();
      onSave(row.source, row.message.id, dots);
      setDraft(null);
      setNotice(result.local ? t("Local dots") : "");
    } catch { setNotice(t("Dot error")); }
    finally { setSaving(false); }
  }
  return <div className={styles.edit}>
    {draft === null ? <button disabled={disabled} aria-label={t("Edit dots")} onClick={() => {
      setDraft(row.segments.map(s => s.topic).join(", ")); setNotice("");
    }}><Tags size={14}/>{row.divider && row.segments.map(s => s.topic).join(" · ")}</button>
      : <form onSubmit={event => { event.preventDefault(); void save(); }}>
        <input aria-label={t("Edit dots")} placeholder={t("Dot names")} value={draft}
          disabled={saving} onChange={event => setDraft(event.target.value)} maxLength={300}/>
        <button disabled={saving || disabled}>{t("Save dots")}</button>
        <button type="button" disabled={saving} aria-label={t("Close dots")} onClick={() => { setDraft(null); setNotice(""); }}><X size={16}/></button>
      </form>}
    {notice && <small role="status">{notice}</small>}
  </div>;
}
