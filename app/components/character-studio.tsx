"use client";

import { ArrowLeft, Box, Check, Ellipsis, Focus, Hand, Minus, Phone, Plus, RotateCcw, Smile, UserRound } from "lucide-react";
import Link from "next/link";
import { useEffect, useId, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import "./character-studio.css";

export type CharacterStudioTab = "outfit" | "expression" | "pose";
type AvatarMode = "live2d" | "3d";

const TOOLS = [
  { id: "outfit", label: "โมเดล", Icon: Box },
  { id: "expression", label: "สีหน้า", Icon: Smile },
  { id: "pose", label: "ท่าทาง", Icon: Hand },
] as const;

export function CharacterStudioInspector({ tab, avatarMode, onTabChange, onModeChange, onCall, blocked, importing, progress, children }: {
  tab: CharacterStudioTab;
  avatarMode: AvatarMode;
  onTabChange: (tab: CharacterStudioTab) => void;
  onModeChange: (mode: AvatarMode) => void;
  onCall: () => void;
  blocked: boolean;
  importing: boolean;
  progress: number | null;
  children: ReactNode;
}) {
  const id = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const inspector = useRef<HTMLElement>(null);
  const scrollBody = useRef<HTMLDivElement>(null);
  const previousView = useRef({ tab, avatarMode });

  useEffect(() => { heading.current?.focus({ preventScroll: true }); }, []);
  useEffect(() => {
    scrollBody.current?.scrollTo(0, 0);
    const previous = previousView.current;
    previousView.current = { tab, avatarMode };
    const section = inspector.current;
    // The short-height layout scrolls the inspector rather than the body. Keep
    // the newly selected control (and the beginning of its tools) in view.
    if (!section || getComputedStyle(section).overflowY !== "auto") return;
    const selector = previous.tab !== tab ? '[role="tab"][aria-selected="true"]'
      : previous.avatarMode !== avatarMode ? '.character-studio-modes [aria-pressed="true"]' : null;
    const selected = selector && section.querySelector<HTMLElement>(selector);
    if (selected) section.scrollTop += selected.getBoundingClientRect().top - section.getBoundingClientRect().top - section.clientTop - 8;
  }, [tab, avatarMode]);

  function moveTab(event: ReactKeyboardEvent<HTMLDivElement>) {
    const tabs = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]'));
    const active = TOOLS.findIndex((tool) => tool.id === tab);
    const next = event.key === "Home" ? 0 : event.key === "End" ? tabs.length - 1
      : event.key === "ArrowRight" ? (active + 1) % tabs.length
      : event.key === "ArrowLeft" ? (active + tabs.length - 1) % tabs.length : -1;
    if (next < 0) return;
    event.preventDefault();
    onTabChange(TOOLS[next].id);
    tabs[next].focus();
  }

  return (
    <section ref={inspector} className="character-studio-inspector" aria-labelledby={id + "-heading"} inert={blocked}>
      <header className="character-studio-head">
        <Link className="character-studio-icon-button" href="/setting" aria-label="กลับไปหน้าตั้งค่า">
          <ArrowLeft size={21} aria-hidden="true" />
        </Link>
        <div className="character-studio-title">
          <span aria-hidden="true">VIVIAN STUDIO</span>
          <h1 ref={heading} id={id + "-heading"} tabIndex={-1}>ตัวละคร</h1>
        </div>
        <button className="character-studio-icon-button" type="button" onClick={onCall} aria-label="โทรหา Vivian">
          <Phone size={20} aria-hidden="true" />
        </button>
      </header>
      <div className="character-studio-controls">
        <div className="character-studio-modes" role="group" aria-label="โหมดตัวละคร">
          <button type="button" aria-pressed={avatarMode === "live2d"} onClick={() => onModeChange("live2d")}>Live2D</button>
          <button type="button" aria-pressed={avatarMode === "3d"} onClick={() => onModeChange("3d")}>3D (VRM / FBX)</button>
        </div>
        <div className="character-studio-tabs" role="tablist" aria-label="ปรับตัวละคร" onKeyDown={moveTab}>
          {TOOLS.map(({ id: toolId, label, Icon }) => (
            <button
              key={toolId}
              id={id + "-" + toolId}
              type="button"
              role="tab"
              aria-selected={tab === toolId}
              aria-controls={id + "-panel"}
              tabIndex={tab === toolId ? 0 : -1}
              onClick={() => onTabChange(toolId)}
            >
              <Icon size={16} aria-hidden="true" />
              {toolId === "outfit" && avatarMode === "3d" ? "โมเดล 3D" : label}
            </button>
          ))}
        </div>
        <p className="character-studio-inspector-hint">ลากเพื่อย้าย · ถ่างนิ้วเพื่อซูม · กดค้างเพื่อเปิดเมนู</p>
        {importing && (
          <div className="character-studio-progress" role="progressbar" aria-label="กำลังนำเข้าโมเดล" aria-valuenow={progress ?? undefined}>
            <span style={{ inlineSize: progress !== null ? progress + "%" : undefined }} />
          </div>
        )}
      </div>
      <div
        ref={scrollBody}
        id={id + "-panel"}
        className="character-studio-body"
        role="tabpanel"
        aria-labelledby={id + "-" + tab}
        tabIndex={0}
      >
        {children}
      </div>
    </section>
  );
}

type PreviewAnchor = { x: number; y: number };
const HOLD_MS = 500;
const HOLD_SLOP = 9;

function focusMenuItem(item?: HTMLButtonElement | null) {
  const menu = item?.parentElement;
  if (!item || !menu) return;
  item.focus({ preventScroll: true });
  const rect = item.getBoundingClientRect();
  const start = menu.getBoundingClientRect().top + menu.clientTop;
  const end = start + menu.clientHeight;
  if (rect.top < start) menu.scrollTop += rect.top - start;
  else if (rect.bottom > end) menu.scrollTop += rect.bottom - end;
}

export function CharacterStudioPreview({ active, canTransform, loading, hasModel, tab, onTabChange, onZoom, onReset }: {
  active: boolean;
  canTransform: boolean;
  loading: boolean;
  hasModel: boolean;
  tab: CharacterStudioTab;
  onTabChange: (tab: CharacterStudioTab) => void;
  onZoom: (direction: -1 | 1) => void;
  onReset: () => void;
}) {
  const id = useId();
  const actions = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const restore = useRef<HTMLElement | null>(null);
  const [point, setPoint] = useState<PreviewAnchor | null>(null);
  const open = active && point !== null;

  useEffect(() => {
    if (!active) return;
    const stage = actions.current?.closest<HTMLElement>("[data-character-preview]");
    if (!stage) return;
    let hold: { pointerId: number; x: number; y: number; timer: number } | null = null;
    let heldPointer: number | null = null;
    let suppressMouseUntil = 0;

    function armRelease(pointerId: number) {
      heldPointer = pointerId;
      suppressMouseUntil = Infinity;
    }
    function stopTrailingMouse(event: MouseEvent) {
      if (performance.now() >= suppressMouseUntil) return;
      // Long-press release may otherwise focus the canvas or click a menu item.
      event.preventDefault();
      event.stopImmediatePropagation();
      if (event.type === "click") suppressMouseUntil = 0;
    }

    function cancelHold() {
      if (hold) window.clearTimeout(hold.timer);
      hold = null;
    }
    function isPreview(target: EventTarget | null) {
      return target === stage || target instanceof Element && target.matches(".live2d-canvas, .scene-layer");
    }
    function beginAt(clientX: number, clientY: number) {
      if (!stage) return;
      const rect = stage.getBoundingClientRect();
      restore.current = stage;
      setPoint({ x: clientX - rect.left, y: clientY - rect.top });
    }
    function onContext(event: MouseEvent) {
      if (!isPreview(event.target)) return;
      event.preventDefault();
      if (hold) armRelease(hold.pointerId);
      cancelHold();
      if (event.clientX === 0 && event.clientY === 0 && stage) {
        const rect = stage.getBoundingClientRect();
        beginAt(rect.left + 12, rect.top + 44);
      } else beginAt(event.clientX, event.clientY);
    }
    function onKey(event: KeyboardEvent) {
      if (event.target !== stage || !(event.key === "ContextMenu" || event.shiftKey && event.key === "F10") || !stage) return;
      event.preventDefault();
      const rect = stage.getBoundingClientRect();
      beginAt(rect.left + 12, rect.top + 44);
    }
    function beginPointer(event: PointerEvent) {
      // A new deliberate press, including a menu choice, is never suppressed.
      heldPointer = null;
      suppressMouseUntil = 0;
      if (event.pointerType === "touch" && !event.isPrimary) cancelHold();
    }
    function onPress(event: PointerEvent) {
      cancelHold();
      if (!event.isPrimary || event.pointerType !== "touch" || !isPreview(event.target)) return;
      const { clientX, clientY, pointerId } = event;
      hold = {
        pointerId,
        x: clientX,
        y: clientY,
        timer: window.setTimeout(() => {
          hold = null;
          armRelease(pointerId);
          beginAt(clientX, clientY);
        }, HOLD_MS),
      };
    }
    function onMove(event: PointerEvent) {
      if (hold && event.pointerId === hold.pointerId && Math.hypot(event.clientX - hold.x, event.clientY - hold.y) > HOLD_SLOP) cancelHold();
    }
    function onEnd(event: PointerEvent) {
      if (hold?.pointerId === event.pointerId) cancelHold();
      if (heldPointer === event.pointerId) {
        heldPointer = null;
        suppressMouseUntil = performance.now() + 350;
      }
    }
    stage.addEventListener("contextmenu", onContext, true);
    stage.addEventListener("keydown", onKey);
    stage.addEventListener("pointerdown", onPress, true);
    stage.addEventListener("mousedown", stopTrailingMouse, true);
    stage.addEventListener("click", stopTrailingMouse, true);
    window.addEventListener("pointerdown", beginPointer, true);
    window.addEventListener("pointermove", onMove, true);
    window.addEventListener("pointerup", onEnd, true);
    window.addEventListener("pointercancel", onEnd, true);
    window.addEventListener("blur", cancelHold);
    return () => {
      cancelHold();
      stage.removeEventListener("contextmenu", onContext, true);
      stage.removeEventListener("keydown", onKey);
      stage.removeEventListener("pointerdown", onPress, true);
      stage.removeEventListener("mousedown", stopTrailingMouse, true);
      stage.removeEventListener("click", stopTrailingMouse, true);
      window.removeEventListener("pointerdown", beginPointer, true);
      window.removeEventListener("pointermove", onMove, true);
      window.removeEventListener("pointerup", onEnd, true);
      window.removeEventListener("pointercancel", onEnd, true);
      window.removeEventListener("blur", cancelHold);
    };
  }, [active]);

  useEffect(() => {
    if (!open) return;
    focusMenuItem(menu.current?.querySelector<HTMLButtonElement>('[role="menuitem"][aria-current="true"]'));
    function dismissOutside(event: Event) {
      if (event.target instanceof Node && !menu.current?.contains(event.target) && !trigger.current?.contains(event.target)) {
        setPoint(null);
      }
    }
    document.addEventListener("pointerdown", dismissOutside, true);
    document.addEventListener("focusin", dismissOutside);
    return () => {
      document.removeEventListener("pointerdown", dismissOutside, true);
      document.removeEventListener("focusin", dismissOutside);
    };
  }, [open]);

  function closeMenu() {
    setPoint(null);
    restore.current?.focus({ preventScroll: true });
  }

  function toggleMenu() {
    if (open) { closeMenu(); return; }
    const stage = actions.current?.closest("[data-character-preview]")?.getBoundingClientRect();
    const rect = trigger.current?.getBoundingClientRect();
    if (!stage || !rect) return;
    restore.current = trigger.current;
    setPoint({ x: rect.right - stage.left - 224, y: rect.bottom - stage.top + 7 });
  }

  function menuKey(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      closeMenu();
      return;
    }
    if (event.key === "Tab") { closeMenu(); return; }
    const items = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)'));
    const current = items.indexOf(document.activeElement as HTMLButtonElement);
    const next = event.key === "Home" ? 0 : event.key === "End" ? items.length - 1
      : event.key === "ArrowDown" ? (current + 1) % items.length
      : event.key === "ArrowUp" ? (current - 1 + items.length) % items.length : -1;
    if (next < 0) return;
    event.preventDefault();
    focusMenuItem(items[next]);
  }

  return (
    <div ref={actions} className="character-studio-preview-actions">
      <div className="character-studio-preview-tag"><span aria-hidden="true" />{canTransform ? "พรีวิวสด" : "พรีวิวตัวละคร"}</div>
      {!hasModel && !loading && (
        <div className="character-studio-preview-empty">
          <UserRound size={24} aria-hidden="true" />
          <strong>ยังไม่ได้เลือกโมเดล</strong>
          <span>เลือกโมเดลในแถบปรับแต่งเพื่อดูที่นี่</span>
        </div>
      )}
      <button ref={trigger} type="button" className="character-studio-icon-button character-studio-options" aria-label="ตัวเลือกพรีวิว" aria-haspopup="menu" aria-expanded={open} aria-controls={open ? id : undefined} onClick={toggleMenu}>
        <Ellipsis size={22} aria-hidden="true" />
      </button>
      <div className="character-studio-view-tools" role="group" aria-label="ปรับมุมพรีวิว">
        <button type="button" aria-label="ซูมออก" onClick={() => onZoom(-1)} disabled={!canTransform}><Minus size={18} aria-hidden="true" /></button>
        <button type="button" aria-label="รีเซ็ตมุมพรีวิว" onClick={onReset} disabled={!canTransform}><Focus size={18} aria-hidden="true" /></button>
        <button type="button" aria-label="ซูมเข้า" onClick={() => onZoom(1)} disabled={!canTransform}><Plus size={18} aria-hidden="true" /></button>
      </div>
      <p className="character-studio-preview-hint">ลากเพื่อย้าย · <span className="character-studio-wheel-hint">เลื่อนล้อเพื่อซูม · คลิกขวาเพื่อเปิดเมนู</span><span className="character-studio-touch-hint">ถ่างนิ้วเพื่อซูม · กดค้างเพื่อเปิดเมนู</span></p>
      {open && point && (
        <div
          ref={menu}
          id={id}
          className="character-studio-menu"
          role="menu"
          aria-label="ตัวเลือกพรีวิว"
          style={{ "--studio-menu-x": point.x + "px", "--studio-menu-y": point.y + "px" } as CSSProperties}
          onKeyDown={menuKey}
        >
          {TOOLS.map(({ id: toolId, label, Icon }) => (
            <button key={toolId} type="button" role="menuitem" aria-current={toolId === tab || undefined} tabIndex={-1} onClick={() => { onTabChange(toolId); closeMenu(); }}>
              <Icon size={17} aria-hidden="true" /><span>{label}</span>
              {toolId === tab && <Check size={15} aria-hidden="true" />}
            </button>
          ))}
          <hr role="separator" />
          <button type="button" role="menuitem" tabIndex={-1} disabled={!canTransform} onClick={() => { onReset(); closeMenu(); }}>
            <RotateCcw size={17} aria-hidden="true" /><span>รีเซ็ตมุมพรีวิว</span>
          </button>
        </div>
      )}
    </div>
  );
}

export function CharacterModelChoices({ label, items, index, disabled, onSelect }: {
  label: string;
  items: ReadonlyArray<{ id: string; image?: string; content?: ReactNode; badge?: ReactNode }>;
  index: number;
  disabled: boolean;
  onSelect: (index: number) => void;
}) {
  return (
    <div role="group" aria-label={label} className="character-studio-models">
      {items.map((item, at) => (
        <button key={item.id} type="button" aria-pressed={at === index} disabled={disabled} className="character-studio-model" onClick={() => onSelect(at)}>
          <span className="character-studio-model-image">
            {item.image ? <img src={item.image} alt="" loading="lazy" decoding="async" draggable={false} /> : <UserRound size={23} aria-hidden="true" />}
          </span>
          <span className="character-studio-model-copy">{item.content}{item.badge}</span>
          {at === index && <Check size={17} aria-hidden="true" />}
        </button>
      ))}
    </div>
  );
}
