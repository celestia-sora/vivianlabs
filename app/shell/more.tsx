"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Brain, Cloud, History, Settings as Cog, Shirt, Image as ImageIcon, Volume2 } from "lucide-react";
import Shell, { THEME_KEY } from "./shell";
import ThemeToggle, { type ThemeToggleValue } from "@/components/ui/smoothui/theme-toggle";
import MorphToggle from "@/components/ui/smoothui/morph-toggle";
import MorphIcon from "@/components/ui/smoothui/morph-icon";

type PanelKey = "conversations" | "memories" | "character" | "scenes" | "voice" | "status" | "settings";
const CARDS: Array<{ key: PanelKey; label: string; hint: string; Icon: typeof Brain; tint: string }> = [
  { key: "conversations", label: "ประวัติแชต", hint: "Chat history", Icon: History, tint: "#7b6cf6" },
  { key: "memories", label: "ความจำ", hint: "Memories", Icon: Brain, tint: "#e0709a" },
  { key: "character", label: "ตัวละคร", hint: "Model, expression, pose", Icon: Shirt, tint: "#b98ad6" },
  { key: "scenes", label: "ฉากหลัง", hint: "Scenes", Icon: ImageIcon, tint: "#3aa6e0" },
  { key: "voice", label: "เสียงพูด", hint: "Voice & language", Icon: Volume2, tint: "#e0a33a" },
  { key: "status", label: "สิทธิ์ & พื้นที่", hint: "Plan & storage", Icon: Cloud, tint: "#38b58a" },
  { key: "settings", label: "ตั้งค่า", hint: "Profile & account", Icon: Cog, tint: "#6b5b7b" },
];
const PIN_KEY = "vivian-pinned-cards";
const LAYOUT_KEY = "vivian-more-layout";
const HOLD_MS = 500;

function MoreView() {
  const router = useRouter();
  const [pinned, setPinned] = useState<PanelKey[]>([]);
  const [list, setList] = useState(false);
  const [theme, setTheme] = useState<ThemeToggleValue>("light");
  const holdTimer = useRef<number | undefined>(undefined);
  const held = useRef(false);
  useEffect(() => {
    queueMicrotask(() => {
      try {
        const raw = JSON.parse(window.localStorage.getItem(PIN_KEY) ?? "[]");
        if (Array.isArray(raw)) setPinned(raw.filter((id): id is PanelKey => CARDS.some((card) => card.key === id)));
        setList(window.localStorage.getItem(LAYOUT_KEY) === "list");
        setTheme(window.localStorage.getItem(THEME_KEY) === "dark" ? "dark" : "light");
      } catch { /* storage unavailable */ }
    });
  }, []);
  const ordered = useMemo(() => [...CARDS].sort((a, b) => Number(pinned.includes(b.key)) - Number(pinned.includes(a.key))), [pinned]);
  function togglePin(key: PanelKey) {
    setPinned((current) => {
      const next = current.includes(key) ? current.filter((id) => id !== key) : [...current, key];
      try { window.localStorage.setItem(PIN_KEY, JSON.stringify(next)); } catch { /* ignore */ }
      return next;
    });
  }
  function open(key: PanelKey) {
    if (held.current) { held.current = false; return; }
    try { window.sessionStorage.setItem("vivian-open-panel", key); } catch { /* ignore */ }
    router.push("/companion");
  }
  const startHold = (key: PanelKey) => { held.current = false; holdTimer.current = window.setTimeout(() => { held.current = true; togglePin(key); }, HOLD_MS); };
  const endHold = () => window.clearTimeout(holdTimer.current);
  function changeTheme(next: ThemeToggleValue) {
    setTheme(next);
    const resolved = next === "dark" ? "dark" : "light";
    document.documentElement.dataset.vivianTheme = resolved;
    try { window.localStorage.setItem(THEME_KEY, resolved); } catch { /* ignore */ }
  }
  return (
    <div className="vs-more">
      <div className={`vs-cards ${list ? "is-list" : ""}`}>
        {ordered.map(({ key, label, hint, Icon, tint }) => (
          <button
            key={key}
            type="button"
            className={`vs-card ${pinned.includes(key) ? "is-pinned" : ""}`}
            onClick={() => open(key)}
            onPointerDown={() => startHold(key)}
            onPointerUp={endHold}
            onPointerLeave={endHold}
            onPointerCancel={endHold}
            onContextMenu={(event) => event.preventDefault()}
            aria-label={`${label}${pinned.includes(key) ? " (pinned)" : ""}`}
          >
            <span className="vs-card-label">{label}<small>{hint}</small></span>
            <Icon size={34} strokeWidth={1.7} color={tint} aria-hidden="true" />
          </button>
        ))}
      </div>
      <section className="vs-prefs" aria-label="Preferences">
        <div className="vs-pref-row"><span>Dark mode</span><ThemeToggle theme={theme} onThemeChange={changeTheme} variant="pill" size="sm" label="Theme" /></div>
        <div className="vs-pref-row">
          <span className="vs-pref-label"><MorphIcon variant={list ? "list" : "grid"} size={20} /> Card layout: {list ? "list" : "grid"}</span>
          <MorphToggle checked={list} variant="morph" size="sm" label="List layout" onChange={(value) => { setList(value); try { window.localStorage.setItem(LAYOUT_KEY, value ? "list" : "grid"); } catch { /* ignore */ } }} />
        </div>
        <p className="vs-pref-hint">Hold a card to pin it.</p>
      </section>
    </div>
  );
}

export default function MorePage() {
  return <Shell title="Hold to pin" right={<button type="button" className="vs-round" aria-label="Settings" onClick={() => { try { window.sessionStorage.setItem("vivian-open-panel", "settings"); } catch { /* ignore */ } window.location.assign("/companion"); }}><Cog size={22} aria-hidden="true" /></button>}><MoreView /></Shell>;
}
