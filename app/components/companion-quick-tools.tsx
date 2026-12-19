"use client";

import Link from "next/link";
import { ChevronRight, Ellipsis, Focus, Minus, Plus, X } from "lucide-react";
import { createPortal } from "react-dom";
import { useEffect, useId, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import { hapticFeedback } from "@/lib/haptics";
import { bindAvatarPreviewHold } from "./avatar-preview-hold";
import "./companion-quick-tools.css";

type QuickAnchor = { stage: HTMLElement; x: number; y: number; waitingForRelease: boolean };
const LABEL = "เครื่องมือด่วนของ Vivian";

export function CompanionQuickTools({ canTransform, loading, onZoom, onReset }: {
  canTransform: boolean;
  loading: boolean;
  onZoom: (direction: -1 | 1) => void;
  onReset: () => void;
}) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const card = useRef<HTMLElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const [anchor, setAnchor] = useState<QuickAnchor | null>(null);
  const open = anchor !== null;
  const waiting = anchor?.waitingForRelease ?? false;

  useEffect(() => {
    const stage = trigger.current?.closest<HTMLElement>("[data-companion-quick-preview]");
    if (!stage) return;
    return bindAvatarPreviewHold(stage, {
      onOpen({ clientX, clientY, source }) {
        const box = stage.getBoundingClientRect();
        opener.current = stage;
        setAnchor({ stage, x: clientX - box.left, y: clientY - box.top, waitingForRelease: source === "hold" });
      },
      onRelease() {
        hapticFeedback();
        setAnchor((value) => value?.waitingForRelease ? { ...value, waitingForRelease: false } : value);
      },
      onBlur() { setAnchor(null); },
    });
  }, []);

  useEffect(() => {
    if (!open) return;
    if (!waiting) closeButton.current?.focus({ preventScroll: true });
    function dismissOutside(event: Event) {
      const target = event.target;
      if (!(target instanceof Node) || card.current?.contains(target) || trigger.current?.contains(target)) return;
      if (waiting && event.type === "focusin" && target === opener.current) return;
      setAnchor(null);
    }
    document.addEventListener("pointerdown", dismissOutside, true);
    document.addEventListener("focusin", dismissOutside);
    return () => {
      document.removeEventListener("pointerdown", dismissOutside, true);
      document.removeEventListener("focusin", dismissOutside);
    };
  }, [open, waiting]);

  function close() {
    setAnchor(null);
    opener.current?.focus({ preventScroll: true });
  }

  function toggle() {
    if (open) { close(); return; }
    const stage = trigger.current?.closest<HTMLElement>("[data-companion-quick-preview]");
    const button = trigger.current?.getBoundingClientRect();
    if (!stage || !button) return;
    const box = stage.getBoundingClientRect();
    opener.current = trigger.current;
    setAnchor({ stage, x: button.right - box.left - 252, y: button.bottom - box.top + 8, waitingForRelease: false });
  }

  function onDialogKey(event: KeyboardEvent<HTMLElement>) {
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    close();
  }

  return <>
    <button
      ref={trigger}
      type="button"
      className="companion-quick-trigger"
      data-companion-quick-trigger=""
      aria-label={LABEL}
      title={LABEL}
      aria-haspopup="dialog"
      aria-expanded={open}
      aria-controls={open ? id : undefined}
      onClick={toggle}
    >
      <Ellipsis size={19} aria-hidden="true" />
    </button>
    {anchor && createPortal(
      <section
        ref={card}
        id={id}
        data-companion-quick-tools=""
        className="companion-quick-tools"
        role="dialog"
        aria-label={LABEL}
        aria-describedby={id + "-help"}
        tabIndex={-1}
        onKeyDown={onDialogKey}
        style={{ "--quick-x": anchor.x + "px", "--quick-y": anchor.y + "px" } as CSSProperties}
      >
        <header className="companion-quick-head">
          <h2>เครื่องมือด่วน</h2>
          <button ref={closeButton} type="button" onClick={close} aria-label="ปิดเครื่องมือด่วน"><X size={17} aria-hidden="true" /></button>
        </header>
        <div className="companion-quick-actions" role="group" aria-label="ปรับมุมมอง Vivian">
          <button type="button" aria-label="ซูมออก" onClick={() => onZoom(-1)} disabled={!canTransform}><Minus size={18} aria-hidden="true" /><span>ซูมออก</span></button>
          <button type="button" aria-label="รีเซ็ตมุมมอง" onClick={onReset} disabled={!canTransform}><Focus size={18} aria-hidden="true" /><span>รีเซ็ต</span></button>
          <button type="button" aria-label="ซูมเข้า" onClick={() => onZoom(1)} disabled={!canTransform}><Plus size={18} aria-hidden="true" /><span>ซูมเข้า</span></button>
        </div>
        <p id={id + "-help"} className="companion-quick-hint">
          {canTransform
            ? <>ลากเพื่อย้าย · <span className="companion-quick-touch-hint">ถ่างนิ้วเพื่อซูม</span><span className="companion-quick-wheel-hint">เลื่อนล้อเพื่อซูม</span></>
            : loading ? "กำลังโหลดตัวละคร…" : "เลือกโมเดลเพื่อปรับมุมมอง"}
        </p>
        <Link className="companion-quick-character" href="/setting?panel=character" onClick={() => setAnchor(null)}>
          ปรับแต่งตัวละคร <ChevronRight size={16} aria-hidden="true" />
        </Link>
      </section>, anchor.stage,
    )}
  </>;
}
