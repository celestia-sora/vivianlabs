export type AvatarPreviewPoint = {
  clientX: number;
  clientY: number;
  source: "hold" | "mouse" | "keyboard";
};

type Contact = {
  source: "touch" | "pointer";
  id: number;
  x: number;
  y: number;
  timer: number;
  opened: boolean;
  valid: boolean;
};

const HOLD_MS = 500;
const HOLD_SLOP = 9;
const RELEASE_SUPPRESS_MS = 350;

/** A mobile hold belongs to the live canvas, never to surrounding controls. */
export function bindAvatarPreviewHold(stage: HTMLElement, actions: {
  onOpen: (point: AvatarPreviewPoint) => void;
  onRelease: () => void;
  onBlur: () => void;
}) {
  const listeners = new AbortController();
  const capture = { capture: true, signal: listeners.signal };
  let contact: Contact | null = null;
  let trailingMouse: { x: number; y: number; until: number } | null = null;
  let ignoreTouchContextUntil = 0;

  function inPreview(target: EventTarget | null) {
    return target === stage || target instanceof Element && target.matches(".live2d-canvas, .scene-layer");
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
    actions.onOpen({ clientX: contact.x, clientY: contact.y, source: "hold" });
  }
  function startHold(source: Contact["source"], id: number, x: number, y: number) {
    cancelPendingHold();
    contact = { source, id, x, y, opened: false, valid: true, timer: window.setTimeout(showHold, HOLD_MS) };
    ignoreTouchContextUntil = Infinity;
  }
  function moveHold(source: Contact["source"], id: number, x: number, y: number) {
    if (contact?.source === source && contact.id === id && Math.hypot(x - contact.x, y - contact.y) > HOLD_SLOP) cancelPendingHold();
  }
  function endHold(source: Contact["source"], id: number) {
    if (contact?.source !== source || contact.id !== id) return;
    const now = performance.now();
    if (contact.opened && trailingMouse) {
      trailingMouse.until = now + RELEASE_SUPPRESS_MS;
      actions.onRelease();
    }
    cancelPendingHold();
    contact = null;
    ignoreTouchContextUntil = now + RELEASE_SUPPRESS_MS;
  }
  function isTrailingMouse(event: MouseEvent) {
    return !!trailingMouse && performance.now() < trailingMouse.until
      && (event.type !== "click" || event.detail !== 0)
      && event.target instanceof Node && stage.contains(event.target)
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
      if (event.button === 2) {
        cancelPendingHold();
        contact = null;
        trailingMouse = null;
        ignoreTouchContextUntil = 0;
      } else stopTrailingMouse(event);
      return;
    }
    trailingMouse = null;
    if (!event.isPrimary) { cancelPendingHold(); return; }
    if (contact?.source !== "touch" && inPreview(event.target)) startHold("pointer", event.pointerId, event.clientX, event.clientY);
  }
  function onPointerMove(event: PointerEvent) {
    moveHold("pointer", event.pointerId, event.clientX, event.clientY);
  }
  function onPointerEnd(event: PointerEvent) {
    // A Safari pointer cancellation does not end a still-active DOM touch.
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
    // Canvas CSS alone does not always suppress the iOS loupe. Claim this
    // contact while keeping the renderer's Pointer Events and controls live.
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
  function openForKeyboard() {
    const rect = stage.getBoundingClientRect();
    actions.onOpen({ clientX: rect.left + 12, clientY: rect.top + 44, source: "keyboard" });
  }
  function onContextMenu(event: MouseEvent) {
    if (!inPreview(event.target)) return;
    event.preventDefault();
    if (contact) { showHold(); return; }
    if (performance.now() < ignoreTouchContextUntil || ("pointerType" in event && event.pointerType === "touch")) return;
    if (event.clientX === 0 && event.clientY === 0) openForKeyboard();
    else actions.onOpen({ clientX: event.clientX, clientY: event.clientY, source: "mouse" });
  }
  function onKey(event: KeyboardEvent) {
    if (event.target !== stage || !(event.key === "ContextMenu" || event.shiftKey && event.key === "F10")) return;
    event.preventDefault();
    openForKeyboard();
  }
  function onBlur() {
    cancelPendingHold();
    contact = null;
    trailingMouse = null;
    ignoreTouchContextUntil = 0;
    actions.onBlur();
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
}
