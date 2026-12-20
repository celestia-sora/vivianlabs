"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent } from "react";
import { Pin, PinOff, Trash2 } from "lucide-react";
import { useVivianLocale } from "@/lib/i18n/client";
import { SHELL_MESSAGES } from "@/lib/i18n/shell";
import { hapticFeedback, hapticPatterns } from "@/lib/haptics";

const HOLD = 750;
const TRAY = 128;

type PointerHold = { pointer: number; x: number; y: number };
type Hold = PointerHold | { key: string };

function inside(event: PointerEvent<HTMLButtonElement>) {
  const { left, right, top, bottom } = event.currentTarget.getBoundingClientRect();
  return event.clientX >= left && event.clientX <= right && event.clientY >= top && event.clientY <= bottom;
}

// Chromium/Samsung can hit-test a legacy click again after a control moves
// or disappears on pointer activation. Quarantine just that compatibility
// click, not the next fresh tap (and never keyboard/assistive activation).
function suppressPressClick(hold: PointerHold, released = false) {
  let release = { x: hold.x, y: hold.y };
  let timer = window.setTimeout(cleanup, released ? 450 : 15_000);
  function cleanup() {
    window.clearTimeout(timer);
    window.removeEventListener("pointerdown", cleanup, true);
    window.removeEventListener("pointerup", lift, true);
    window.removeEventListener("pointercancel", lift, true);
    window.removeEventListener("click", click, true);
    window.removeEventListener("blur", cleanup);
  }
  function lift(event: globalThis.PointerEvent) {
    if (event.pointerId !== hold.pointer) return;
    // Some browsers give a cancel at (0, 0) after the original target disappears.
    if (event.type === "pointerup") release = { x: event.clientX, y: event.clientY };
    window.clearTimeout(timer);
    timer = window.setTimeout(cleanup, 450);
  }
  function click(event: MouseEvent) {
    if (!event.isTrusted || event.detail === 0 || event.button !== 0) return;
    if (Math.hypot(event.clientX - release.x, event.clientY - release.y) > 26
        && Math.hypot(event.clientX - hold.x, event.clientY - hold.y) > 26) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    cleanup();
  }
  window.addEventListener("pointerdown", cleanup, true);
  window.addEventListener("pointerup", lift, true);
  window.addEventListener("pointercancel", lift, true);
  window.addEventListener("click", click, true);
  window.addEventListener("blur", cleanup, { once: true });
}
function HoldDelete({ title, disabled, commit }: { title: string; disabled: boolean; commit: () => void }) {
  const { t } = useVivianLocale(SHELL_MESSAGES);
  const active = useRef<Hold | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const button = useRef<HTMLButtonElement>(null);
  const stop = useCallback(() => {
    clearTimeout(timer.current);
    active.current = null;
    button.current?.removeAttribute("data-holding");
  }, []);
  useLayoutEffect(() => { if (disabled) stop(); return stop; }, [disabled, stop]);
  useEffect(() => {
    const hide = () => { if (document.hidden) stop(); };
    const extraPointer = (event: globalThis.PointerEvent) => {
      if (active.current && (!("pointer" in active.current) || active.current.pointer !== event.pointerId)) stop();
    };
    window.addEventListener("blur", stop);
    document.addEventListener("visibilitychange", hide);
    document.addEventListener("pointerdown", extraPointer, true);
    return () => {
      window.removeEventListener("blur", stop);
      document.removeEventListener("visibilitychange", hide);
      document.removeEventListener("pointerdown", extraPointer, true);
    };
  }, [stop]);
  function start(hold: Hold) {
    if (disabled || active.current) return;
    active.current = hold;
    button.current?.setAttribute("data-holding", "true");
    timer.current = setTimeout(() => {
      const el = button.current;
      if (active.current !== hold || !el?.isConnected || el.disabled || el.closest("[inert]") || document.hidden) { stop(); return; }
      if ("pointer" in hold) {
        // The tray can move or scroll without delivering another pointermove.
        const hit = document.elementFromPoint(hold.x, hold.y);
        if (!hit || !el.contains(hit)) { stop(); return; }
        suppressPressClick(hold);
      }
      stop();
      hapticFeedback(hapticPatterns.confirm);
      commit();
    }, HOLD);
  }
  return <button ref={button} type="button" className="vs-thread-action vs-thread-delete" disabled={disabled}
    data-haptic-off="" aria-label={t("Hold to delete {title}", { title })} title={t("Hold to delete")}
    style={{ "--thread-hold": HOLD + "ms" } as CSSProperties}
    onPointerDown={event => {
      if (!event.isPrimary || event.button !== 0) return;
      event.currentTarget.focus({ preventScroll: true });
      event.currentTarget.setPointerCapture(event.pointerId);
      start({ pointer: event.pointerId, x: event.clientX, y: event.clientY });
    }}
    onPointerMove={event => {
      const h = active.current;
      if (!h || !("pointer" in h) || h.pointer !== event.pointerId) return;
      if (Math.hypot(event.clientX - h.x, event.clientY - h.y) > 14 || !inside(event)) stop();
    }}
    onPointerUp={stop} onPointerCancel={stop} onLostPointerCapture={stop} onPointerLeave={stop} onBlur={stop}
    onContextMenu={event => event.preventDefault()}
    onKeyDown={event => {
      if (event.key !== " " && event.key !== "Enter") return;
      event.preventDefault();
      if (!event.repeat) start({ key: event.key });
    }}
    onKeyUp={event => { if (active.current && "key" in active.current && active.current.key === event.key) { event.preventDefault(); stop(); } }}
    onClick={event => { event.preventDefault(); event.stopPropagation(); }}>
    <span className="vs-delete-water" aria-hidden="true"><svg viewBox="0 0 96 8" preserveAspectRatio="none"><path d="M0 4 Q8 -2 16 4 T32 4 T48 4 T64 4 T80 4 T96 4 V8 H0Z" /></svg></span>
    <Trash2 size={16} aria-hidden="true" /><span className="vs-thread-action-label">{t("Delete")}</span>
  </button>;
}

interface ThreadRowProps {
  id: string; title: string; meta: string; active: boolean; pinned: boolean; atLimit: boolean; disabled: boolean;
  open: boolean; onReveal: (open: boolean) => void; onVisit: () => void; onPin: () => void; onDelete: () => void;
  restore?: boolean; hintId: string;
}
type Drag = { id: number; x: number; y: number; origin: number | null; moved: number };
const clampOffset = (offset: number) => Math.max(-TRAY, Math.min(0, offset));
export function ThreadRow({ id, title, meta, active, pinned, atLimit, disabled, open, onReveal, onVisit, onPin, onDelete, restore, hintId }: ThreadRowProps) {
  const row = useRef<HTMLLIElement>(null);
  const lane = useRef<HTMLDivElement>(null);
  const face = useRef<HTMLButtonElement>(null);
  const { t } = useVivianLocale(SHELL_MESSAGES);
  const actions = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const skipClick = useRef(false);
  const pinTap = useRef<(PointerHold & { moved: boolean }) | null>(null);
  const [offset, setOffset] = useState<number | null>(null);
  const dragging = offset !== null;
  const cancelDrag = useCallback(() => {
    if (drag.current && drag.current.origin !== null) skipClick.current = true;
    drag.current = null;
    pinTap.current = null;
    setOffset(null);
  }, []);
  useEffect(() => {
    if (!open && !dragging) return;
    const el = row.current;
    const cancel = () => {
      cancelDrag();
      if (open) onReveal(false);
    };
    const hide = () => { if (document.hidden) cancel(); };
    // A row scrolled out of the clipping list should not stay armed offscreen.
    const observer = el && typeof IntersectionObserver !== "undefined"
      ? new IntersectionObserver(([entry]) => { if (!entry.isIntersecting) cancel(); })
      : null;
    if (observer && el) observer.observe(el);
    window.addEventListener("blur", cancel);
    document.addEventListener("visibilitychange", hide);
    return () => {
      observer?.disconnect();
      window.removeEventListener("blur", cancel);
      document.removeEventListener("visibilitychange", hide);
    };
  }, [cancelDrag, dragging, open, onReveal]);
  useEffect(() => {
    if (!open) return;
    const outside = (event: globalThis.PointerEvent) => {
      if (event.target instanceof Node && !row.current?.contains(event.target)) onReveal(false);
    };
    document.addEventListener("pointerdown", outside, true);
    return () => document.removeEventListener("pointerdown", outside, true);
  }, [open, onReveal]);
  function revealWithFocus() {
    if (disabled) return;
    onReveal(true);
    requestAnimationFrame(() => actions.current?.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus({ preventScroll: true }));
  }
  function finish(event: PointerEvent<HTMLButtonElement>, canceled = false) {
    const d = drag.current;
    if (!d || d.id !== event.pointerId) return;
    drag.current = null;
    setOffset(null);
    if (d.origin === null) return;
    skipClick.current = true;
    if (canceled || disabled) return;
    suppressPressClick({ pointer: event.pointerId, x: event.clientX, y: event.clientY }, true);
    const next = d.moved < -28 ? true : d.moved > 28 ? false : open;
    if (next && !open) hapticFeedback(hapticPatterns.pick);
    onReveal(next);
  }
  const trayExposed = open && !disabled && !dragging;
  const pinDisabled = !trayExposed || (!pinned && atLimit);
  const Icon = pinned ? PinOff : Pin;
  function activatePin() {
    if (pinDisabled) return;
    onPin(); onReveal(false); face.current?.focus({ preventScroll: true });
  }
  return <li ref={row} className="vs-thread-row" data-chat-id={id} data-open={trayExposed} data-dragging={dragging && !disabled || undefined} data-restored={restore || undefined}
    style={{ "--thread-tray": TRAY + "px", "--thread-offset": (disabled ? 0 : offset ?? (open ? -TRAY : 0)) + "px" } as CSSProperties}
    onBlur={event => { if (open && event.relatedTarget && !event.currentTarget.contains(event.relatedTarget as Node)) onReveal(false); }}
    onKeyDown={event => {
      if (event.key === "ArrowLeft" || event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) { event.preventDefault(); revealWithFocus(); }
      if (open && (event.key === "ArrowRight" || event.key === "Escape")) {
        event.preventDefault(); event.stopPropagation(); onReveal(false); face.current?.focus({ preventScroll: true });
      }
    }}>
    <div ref={lane} className="vs-thread-lane">
      <button ref={face} type="button" className="vs-chat-item" disabled={disabled} aria-current={active ? "true" : undefined} aria-describedby={hintId}
        aria-keyshortcuts="ArrowLeft Shift+F10" title={t("Swipe left or right-click for chat actions")}
        onContextMenu={event => { if (disabled) return; event.preventDefault(); revealWithFocus(); }}
        onPointerDown={event => {
          if (disabled || !event.isPrimary || event.button !== 0) return;
          skipClick.current = false;
          drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY, origin: null, moved: 0 };
        }}
        onPointerMove={event => {
          const d = drag.current;
          if (!d || d.id !== event.pointerId || disabled) return;
          const x = event.clientX - d.x, y = event.clientY - d.y;
          if (d.origin === null) {
            if (Math.max(Math.abs(x), Math.abs(y)) < 7) return;
            if (Math.abs(y) >= Math.abs(x) * .85) { drag.current = null; skipClick.current = true; return; }
            // Re-grabs can start while the lane is still settling. Read its
            // visual position once before turning off the transform transition.
            const laneX = lane.current?.getBoundingClientRect().left;
            const rowX = row.current?.getBoundingClientRect().left;
            if (laneX === undefined || rowX === undefined) return;
            d.origin = clampOffset(laneX - rowX);
            skipClick.current = true;
            event.currentTarget.setPointerCapture(event.pointerId);
          }
          d.moved = x;
          setOffset(clampOffset(d.origin + x));
        }}
        onPointerUp={event => finish(event)} onPointerCancel={event => finish(event, true)} onLostPointerCapture={event => finish(event, true)}
        onPointerLeave={event => { if (event.pointerType === "mouse" && drag.current?.origin === null) drag.current = null; }}
        onClick={event => {
          if (event.detail && skipClick.current) { skipClick.current = false; return; }
          if (trayExposed) onReveal(false); else onVisit();
        }}>
        <span className="vs-thread-title">{pinned && <Pin size={12} aria-label={t("Pinned")} />}<span>{title}</span></span><small>{meta}</small>
      </button>
      <div ref={actions} className="vs-thread-actions" inert={!trayExposed} aria-hidden={!trayExposed || undefined}>
        <button type="button" className="vs-thread-action vs-thread-pin" disabled={pinDisabled}
          aria-pressed={pinned} aria-label={t(pinned ? "Unpin {title}" : "Pin {title}", { title })} title={!pinned && atLimit ? t("Up to five pinned chats") : undefined}
          onPointerDown={event => {
            pinTap.current = null;
            if (pinDisabled || !event.isPrimary || event.button !== 0 || (event.pointerType !== "touch" && event.pointerType !== "pen")) return;
            event.currentTarget.setPointerCapture(event.pointerId);
            pinTap.current = { pointer: event.pointerId, x: event.clientX, y: event.clientY, moved: false };
          }}
          onPointerMove={event => {
            const tap = pinTap.current;
            if (tap?.pointer === event.pointerId && (Math.hypot(event.clientX - tap.x, event.clientY - tap.y) > 12 || !inside(event))) tap.moved = true;
          }}
          onPointerCancel={() => { pinTap.current = null; }}
          onLostPointerCapture={() => { pinTap.current = null; }}
          onPointerUp={event => {
            const tap = pinTap.current; pinTap.current = null;
            if (!tap || tap.pointer !== event.pointerId) return;
            suppressPressClick({ pointer: tap.pointer, x: event.clientX, y: event.clientY }, true);
            if (pinDisabled || tap.moved || !inside(event) || Math.hypot(event.clientX - tap.x, event.clientY - tap.y) > 12) return;
            // Chromium sometimes omits the click for an otherwise valid tap immediately after a swipe.
            hapticFeedback(hapticPatterns.tick);
            activatePin();
          }}
          onClick={event => {
            const native = event.nativeEvent as MouseEvent & { pointerType?: string; sourceCapabilities?: { firesTouchEvents?: boolean } };
            if (event.detail > 0 && (native.pointerType === "touch" || native.pointerType === "pen" || native.sourceCapabilities?.firesTouchEvents)) return;
            activatePin();
          }}>
          <Icon size={16} aria-hidden="true" /><span className="vs-thread-action-label">{t(pinned ? "Unpin" : "Pin")}</span>
        </button>
        {trayExposed ? <HoldDelete title={title} disabled={disabled} commit={onDelete} /> : <span aria-hidden="true" className="vs-thread-action vs-thread-delete"><Trash2 size={16} /><span className="vs-thread-action-label">{t("Delete")}</span></span>}
      </div>
    </div>
    <button type="button" className="vs-thread-reveal" aria-label={t("Actions for {title}", { title })} disabled={disabled} tabIndex={trayExposed ? -1 : 0} onClick={revealWithFocus}>{t("Actions")}</button>
  </li>;
}
