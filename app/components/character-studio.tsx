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
        <div className="character-studio-tabs" role="tablist" aria-label="ปรับตัวละคร"
          style={{ "--studio-tab-index": TOOLS.findIndex((tool) => tool.id === tab) } as CSSProperties}
          onKeyDown={moveTab}>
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
        <div key={tab + ":" + avatarMode} className="character-studio-section">{children}</div>
      </div>
    </section>
  );
}

type PreviewAnchor = { x: number; y: number; waitingForTouchEnd?: boolean };
type PreviewContact = {
  source: "touch" | "pointer"; id: number; x: number; y: number; timer: number; opened: boolean; valid: boolean;
};
const HOLD_MS = 500;
const HOLD_SLOP = 9;
const RELEASE_SUPPRESS_MS = 350;

function focusMenuItem(item?: HTMLButtonElement | null) {
  const menu = item?.parentElement;
  if (!item || !menu) return;
  item.focus({ preventScroll: true });
  // Layout offsets ignore the temporary visual scale of the spring.
  const start = item.offsetTop - menu.scrollTop;
  const end = start + item.offsetHeight;
  if (start < 0) menu.scrollTop += start;
  else if (end > menu.clientHeight) menu.scrollTop += end - menu.clientHeight;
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
  const waitingForTouchEnd = Boolean(point?.waitingForTouchEnd);

  useEffect(() => {
    if (!active) return;
    const stage = actions.current?.closest<HTMLElement>("[data-character-preview]");
    if (!stage) return;

    const listeners = new AbortController();
    const capture = { capture: true, signal: listeners.signal };
    let contact: PreviewContact | null = null;
    let trailingMouse: (PreviewAnchor & { until: number }) | null = null;
    let ignoreTouchContextUntil = 0;

    function inPreview(target: EventTarget | null) {
      return target === stage || target instanceof Element && target.matches(".live2d-canvas, .scene-layer");
    }
    function openAt(clientX: number, clientY: number, waitingForTouchEnd = false) {
      if (!stage) return;
      const rect = stage.getBoundingClientRect();
      restore.current = stage;
      setPoint({ x: clientX - rect.left, y: clientY - rect.top, waitingForTouchEnd });
    }
    function cancelPendingHold() {
      if (!contact) return;
      window.clearTimeout(contact.timer);
      contact.valid = false;
    }
    function showHold() {
      if (!contact?.valid || contact.opened) return;
      window.clearTimeout(contact.timer);
      contact.opened = true;
      trailingMouse = { x: contact.x, y: contact.y, until: Infinity };
      openAt(contact.x, contact.y, true);
    }
    function startHold(source: PreviewContact["source"], id: number, x: number, y: number) {
      cancelPendingHold();
      contact = { source, id, x, y, opened: false, valid: true, timer: window.setTimeout(showHold, HOLD_MS) };
      ignoreTouchContextUntil = Infinity;
    }
    function moveHold(source: PreviewContact["source"], id: number, x: number, y: number) {
      if (contact?.source === source && contact.id === id && Math.hypot(x - contact.x, y - contact.y) > HOLD_SLOP) cancelPendingHold();
    }
    function endHold(source: PreviewContact["source"], id: number) {
      if (contact?.source !== source || contact.id !== id) return;
      const now = performance.now();
      if (contact.opened && trailingMouse) {
        trailingMouse.until = now + RELEASE_SUPPRESS_MS;
        setPoint((current) => current?.waitingForTouchEnd ? { ...current, waitingForTouchEnd: false } : current);
      }
      cancelPendingHold();
      contact = null;
      // WebKit/Chromium may deliver a delayed contextmenu even after touchend.
      // This contact has already opened the editor menu or was a tap/drag.
      ignoreTouchContextUntil = now + RELEASE_SUPPRESS_MS;
    }
    function isTrailingMouse(event: MouseEvent) {
      return !!trailingMouse && performance.now() < trailingMouse.until
        && event.target instanceof Node && !!stage?.contains(event.target)
        && Math.hypot(event.clientX - trailingMouse.x, event.clientY - trailingMouse.y) <= HOLD_SLOP;
    }
    function stopTrailingMouse(event: MouseEvent) {
      if (!isTrailingMouse(event)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (event.type === "click") trailingMouse = null;
    }
    function onPointerDown(event: PointerEvent) {
      if (event.pointerType !== "touch") {
        if (isTrailingMouse(event)) { stopTrailingMouse(event); return; }
        if (event.button === 2) {
          cancelPendingHold();
          contact = null;
          trailingMouse = null;
          ignoreTouchContextUntil = 0;
        }
        return;
      }
      // A deliberate second tap is never mistaken for the previous release.
      trailingMouse = null;
      if (!event.isPrimary) { cancelPendingHold(); return; }
      if (contact?.source !== "touch" && inPreview(event.target)) startHold("pointer", event.pointerId, event.clientX, event.clientY);
    }
    function onPointerMove(event: PointerEvent) {
      moveHold("pointer", event.pointerId, event.clientX, event.clientY);
    }
    function onPointerEnd(event: PointerEvent) {
      // Do not clear an active DOM touch when Safari cancels only its pointer.
      endHold("pointer", event.pointerId);
    }
    function onAnyTouchStart(event: TouchEvent) {
      trailingMouse = null;
      if (event.touches.length > 1) cancelPendingHold();
    }
    function onPreviewTouchStart(event: TouchEvent) {
      if (!inPreview(event.target) || event.touches.length !== 1) return;
      const finger = event.changedTouches[0];
      if (!finger) return;
      // CSS suppresses the callout but not every iOS loupe. Take ownership of
      // the canvas touch before the native gesture can cancel it; leave normal
      // controls and the inspector on native touch/click behavior.
      if (event.cancelable) event.preventDefault();
      startHold("touch", finger.identifier, finger.clientX, finger.clientY);
    }
    function onTouchMove(event: TouchEvent) {
      if (contact?.source !== "touch") return;
      for (let i = 0; i < event.changedTouches.length; i++) {
        const finger = event.changedTouches[i];
        if (finger) moveHold("touch", finger.identifier, finger.clientX, finger.clientY);
      }
    }
    function onTouchEnd(event: TouchEvent) {
      for (let i = 0; i < event.changedTouches.length; i++) {
        const finger = event.changedTouches[i];
        if (finger) endHold("touch", finger.identifier);
      }
    }
    function onContextMenu(event: MouseEvent) {
      if (!inPreview(event.target)) return;
      event.preventDefault();
      if (contact) { showHold(); return; }
      if (performance.now() < ignoreTouchContextUntil || ("pointerType" in event && event.pointerType === "touch")) return;
      if (event.clientX === 0 && event.clientY === 0 && stage) {
        const rect = stage.getBoundingClientRect();
        openAt(rect.left + 12, rect.top + 44);
      } else openAt(event.clientX, event.clientY);
    }
    function onKey(event: KeyboardEvent) {
      if (event.target !== stage || !(event.key === "ContextMenu" || event.shiftKey && event.key === "F10") || !stage) return;
      event.preventDefault();
      const rect = stage.getBoundingClientRect();
      openAt(rect.left + 12, rect.top + 44);
    }
    function onBlur() {
      cancelPendingHold();
      contact = null;
      trailingMouse = null;
      ignoreTouchContextUntil = 0;
      setPoint(null);
    }

    stage.addEventListener("contextmenu", onContextMenu, capture);
    stage.addEventListener("keydown", onKey, { signal: listeners.signal });
    stage.addEventListener("mousedown", stopTrailingMouse, capture);
    stage.addEventListener("click", stopTrailingMouse, capture);
    stage.addEventListener("touchstart", onPreviewTouchStart, { ...capture, passive: false });
    window.addEventListener("pointerdown", onPointerDown, capture);
    window.addEventListener("pointermove", onPointerMove, capture);
    window.addEventListener("pointerup", onPointerEnd, capture);
    window.addEventListener("pointercancel", onPointerEnd, capture);
    window.addEventListener("touchstart", onAnyTouchStart, { ...capture, passive: true });
    window.addEventListener("touchmove", onTouchMove, { ...capture, passive: true });
    window.addEventListener("touchend", onTouchEnd, capture);
    window.addEventListener("touchcancel", onTouchEnd, capture);
    window.addEventListener("blur", onBlur, { signal: listeners.signal });
    return () => {
      cancelPendingHold();
      listeners.abort();
    };
  }, [active]);

  useEffect(() => {
    if (!open) return;
    // Let the original contact finish before moving focus off the preview.
    if (!waitingForTouchEnd) focusMenuItem(menu.current?.querySelector<HTMLButtonElement>('[role="menuitem"][aria-current="true"]'));
    function dismissOutside(event: Event) {
      if (waitingForTouchEnd && event.type === "focusin" && event.target === restore.current) return;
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
  }, [open, waitingForTouchEnd]);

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
