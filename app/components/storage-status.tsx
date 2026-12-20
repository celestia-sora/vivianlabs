"use client";

import { useVivianLocale } from "@/lib/i18n/client";
import { APP_LOCALE_TAGS } from "@/lib/i18n/locale";
import { STORAGE_MESSAGES } from "./storage-status.messages";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { ChevronRight, HardDrive, X } from "lucide-react";
import { authFetch } from "@/lib/auth/fetch";
import { formatStorageBytes, type ProviderStorageStatus } from "@/lib/storage-status";
import type { PersonalStorageUsage, StorageUsage } from "@/lib/cloud-storage";
import { TahoeSettingRow } from "./settings-ui";
import { InlineLoading } from "./loading-indicators";
import { CLOUD_TIER_REQUIRED_MESSAGE, SELECTED_STORAGE_LIMIT_BYTES, type AccountSummary, type TierKey } from "./tier-panel";

interface StorageStatusResponse {
  cloudAllowed?: boolean;
  tier?: TierKey;
  usedBytes?: number | null;
  personalLimitBytes?: number | null;
  limitBytes?: number | null;
  personalUsage?: PersonalStorageUsage | null;
  personal?: { usedBytes?: number | null; limitBytes?: number | null } | null;
  storage?: { usedBytes?: number | null; limitBytes?: number | null } | null;
  supabase?: ProviderStorageStatus | null;
  r2?: (ProviderStorageStatus & {
    categories?: StorageUsage | null;
    quotaUsage?: StorageUsage | null;
    personalLimitBytes?: number | null;
  }) | null;
  checkedAt?: string;
}

function firstBytes(...values: Array<number | null | undefined>): number | null {
  return values.find((value): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 0) ?? null;
}

function personalBytes(value: number): string {
  if (value > 0 && value < 1024 * 1024) return formatStorageBytes(value);
  const amount = value / (1024 * 1024);
  return `${amount.toLocaleString("th-TH", { maximumFractionDigits: 1 })} MiB`;
}

function MeasurementSkeleton() {
  return <span className="vivian-storage-skeleton" aria-hidden="true"><i /><i /></span>;
}

function StorageMeter({
  name,
  used,
  limit,
  description,
  pending,
  displayBytes = formatStorageBytes,
}: {
  name: string;
  used: number | null;
  limit: number | null;
  description?: string;
  pending?: boolean;
  displayBytes?: (bytes: number) => string;
}) {
  const { t } = useVivianLocale(STORAGE_MESSAGES);
  const hasUsage = used !== null && limit !== null && limit > 0;
  const label = used !== null ? (hasUsage ? t("ใช้ {used} จาก {limit}", { used: displayBytes(used), limit: displayBytes(limit) }) : t("ใช้ {used}", { used: displayBytes(used) })) : t("ยังตรวจสอบการใช้งานไม่ได้");
  return (
    <section className="settings-storage-meter">
      <h3>{name}</h3>
      {pending && used === null ? <MeasurementSkeleton /> : <p className="settings-storage-amount">{label}</p>}
      {hasUsage && (
        <progress aria-label={t("พื้นที่ใช้งานของ {name}", { name: name })} aria-valuetext={label} max={limit} value={Math.min(used, limit)} className={used / limit >= .9 ? "is-near-limit" : undefined} />
      )}
      {used === null && limit !== null && limit > 0 && <p className="settings-storage-note">{t("ความจุ {limit}", { limit: displayBytes(limit) })}</p>}
      {description && <p className="settings-storage-note">{description}</p>}
    </section>
  );
}

function StorageBreakdown({ categories, quota }: { categories: StorageUsage | null | undefined; quota: StorageUsage | null | undefined }) {
  const { t } = useVivianLocale(STORAGE_MESSAGES);
  const labels = { live2d: t("โมเดล Live2D"), other: t("ฉากและไฟล์อื่น ๆ") };
  const items = (["live2d", "other"] as const).flatMap((key) => {
    const used = firstBytes(categories?.[key]?.used);
    return used === null ? [] : [{ label: labels[key], used, reserved: firstBytes(quota?.[key]?.used) }];
  });
  if (!items.length) return null;
  return (
    <dl className="settings-storage-categories" aria-label={t("แยกตามประเภทที่ระบบวัดได้")}>
      {items.map(({ label, used, reserved }) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>
            {formatStorageBytes(used)}
            {reserved !== null && reserved !== used && <small>{t("นับในโควตา {amount}", { amount: formatStorageBytes(reserved) })}</small>}
          </dd>
        </div>
      ))}
    </dl>
  );
}

function StorageStatus({ account, onRequestSelected }: { account?: AccountSummary | null; onRequestSelected?: () => void }) {
  const { t, locale } = useVivianLocale(STORAGE_MESSAGES);
  const [status, setStatus] = useState<StorageStatusResponse | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(true);
  const controller = useRef<AbortController | null>(null);
  const refresh = useCallback(async (manual = false) => {
    if (controller.current || document.hidden) return;
    const abort = new AbortController();
    controller.current = abort;
    setRefreshing(true);
    if (manual) setNotice(null);
    try {
      const response = await authFetch("/api/storage/status", { cache: "no-store", signal: AbortSignal.any([abort.signal, AbortSignal.timeout(12_000)]) });
      if (!response.ok) throw new Error("Storage unavailable");
      const next = await response.json() as StorageStatusResponse;
      if (!abort.signal.aborted) { setStatus(next); setNotice(null); }
    } catch {
      if (!abort.signal.aborted) setNotice("รีเฟรชล่าสุดไม่สำเร็จ ข้อมูลที่แสดงอาจไม่ใช่ข้อมูลล่าสุด");
    } finally {
      if (controller.current === abort) controller.current = null;
      if (!abort.signal.aborted) setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    const initial = window.setTimeout(() => { void refresh(); }, 0);
    const timer = window.setInterval(() => { void refresh(); }, 5_000);
    const update = () => { void refresh(); };
    window.addEventListener("vivian-storage-changed", update);
    document.addEventListener("visibilitychange", update);
    return () => {
      window.clearTimeout(initial);
      window.clearInterval(timer);
      controller.current?.abort();
      controller.current = null;
      window.removeEventListener("vivian-storage-changed", update);
      document.removeEventListener("visibilitychange", update);
    };
  }, [refresh]);

  const tier = status?.tier ?? account?.tier;
  const isFree = status?.cloudAllowed === false || tier === "free";
  const pending = refreshing && !status && !notice && !isFree;
  const singleMeter = tier === "selected" || (!tier && pending);

  return (
    <div className="settings-storage-content">
      <div className={`vivian-storage-measurements${singleMeter ? " is-single-meter" : ""}`} aria-busy={pending || undefined}>
        {isFree ? (
          <section className="settings-storage-free">
            <h3>Cloud R2</h3>
            <p className="settings-storage-amount">{t("ไม่รวมในแพ็กเกจ Free")}</p>
            <p className="settings-storage-note">{t(CLOUD_TIER_REQUIRED_MESSAGE)}</p>
            <p className="settings-storage-note">{t("ยังใช้โมเดลที่เก็บในเครื่องและเลือกฉากสำเร็จรูปได้ตามปกติ")}</p>
            {onRequestSelected && <button type="button" className="settings-storage-action-button" onClick={onRequestSelected}>{t("ขออัปเป็น Selected")}</button>}
          </section>
        ) : tier === "selected" ? (
          <StorageMeter
            name={t("Cloud R2 ส่วนตัว")}
            used={firstBytes(status?.usedBytes, status?.personalUsage?.used, status?.personal?.usedBytes, status?.storage?.usedBytes, status?.r2?.usedBytes, account?.storage?.usedBytes)}
            limit={firstBytes(status?.personalLimitBytes, status?.limitBytes, status?.personalUsage?.limit, status?.personal?.limitBytes, status?.storage?.limitBytes, status?.r2?.personalLimitBytes, status?.r2?.limitBytes, account?.storage?.limitBytes, SELECTED_STORAGE_LIMIT_BYTES)}
            pending={pending}
            displayBytes={personalBytes}
            description={t("พื้นที่เก็บโมเดลและฉากส่วนตัวบน Cloud R2")}
          />
        ) : tier === "sorachan" ? (
          <>
            <StorageMeter name={t("Cloud R2 · พื้นที่รวม")} pending={pending} used={firstBytes(status?.r2?.usedBytes)} limit={firstBytes(status?.r2?.limitBytes)} description={t("โมเดลและฉากใช้โควตาร่วมกัน")} />
            <StorageBreakdown categories={status?.r2?.categories} quota={status?.r2?.quotaUsage} />
            <StorageMeter name={t("แชตและความจำ · พื้นที่รวม")} pending={pending} used={firstBytes(status?.supabase?.usedBytes)} limit={firstBytes(status?.supabase?.limitBytes)} />
          </>
        ) : pending ? (
          <MeasurementSkeleton />
        ) : !notice ? (
          <p className="settings-storage-note">{t("ยังตรวจสอบพื้นที่จัดเก็บไม่ได้")}</p>
        ) : null}
      </div>
      <footer className="settings-storage-footer">
        {pending ? <InlineLoading label={t("กำลังตรวจสอบพื้นที่จัดเก็บ…")} /> : (
          <small>{status?.checkedAt ? t("ตรวจล่าสุด {time}", { time: new Date(status.checkedAt).toLocaleTimeString(APP_LOCALE_TAGS[locale]) }) : t("ยังไม่มีเวลาตรวจล่าสุด")}</small>
        )}
        <button type="button" className="settings-storage-action-button" disabled={refreshing} onClick={() => { void refresh(true); }}>{t("รีเฟรช")}</button>
      </footer>
      {notice && <p role="status" className="settings-storage-note">{t(notice)}</p>}
    </div>
  );
}

function sheetMotionMs(element: HTMLElement, property: string) {
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches || typeof element.animate !== "function") return 0;
  const timing = getComputedStyle(element).getPropertyValue(property).trim();
  const duration = Number.parseFloat(timing) * (timing.endsWith("ms") ? 1 : 1000);
  return duration > 0 ? duration : 0;
}

export function StorageSettings({
  account,
  onRequestSelected,
  openOnMount = false,
}: {
  account?: AccountSummary | null;
  onRequestSelected?: () => void;
  openOnMount?: boolean;
}) {
  const { t } = useVivianLocale(STORAGE_MESSAGES);
  const titleId = useId();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const openerRef = useRef<HTMLElement | null>(null);
  const fallbackRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<{ element: HTMLElement; top: number } | null>(null);
  const panelRef = useRef<HTMLElement>(null);
  const grip = useRef<{ pointerId: number; y: number } | null>(null);
  const entrance = useRef<Animation | null>(null);
  const exit = useRef<Animation | null>(null);
  const exitTimer = useRef<number | undefined>(undefined);
  const backdropDown = useRef(false);
  const restoreFocus = useRef(true);
  const [open, setOpen] = useState(false);

  const show = useCallback(() => {
    const dialog = dialogRef.current;
    if (!dialog || dialog.open) return;
    const trigger = fallbackRef.current?.querySelector<HTMLButtonElement>("button");
    const focused = document.activeElement;
    openerRef.current = focused === trigger ? trigger ?? null : null;
    const scroller = trigger?.closest<HTMLElement>(".floating-panel-body");
    scrollRef.current = scroller ? { element: scroller, top: scroller.scrollTop } : null;
    restoreFocus.current = true;
    dialog.showModal();
    setOpen(true);
    const panel = panelRef.current;
    const duration = panel ? sheetMotionMs(panel, "--vx-sheet-in") : 0;
    if (panel && duration) {
      entrance.current?.cancel();
      const distance = Math.min(176, Math.round(window.innerHeight * .23));
      entrance.current = panel.animate([
        { transform: "translateY(" + distance + "px) scale(.974)", opacity: .55, offset: 0, easing: "cubic-bezier(.14,.82,.3,1)" },
        { transform: "translateY(6px) scale(.995)", opacity: 1, offset: .63, easing: "ease-out" },
        { transform: "translateY(-3px) scale(1.003)", opacity: 1, offset: .84, easing: "ease-out" },
        { transform: "none", opacity: 1, offset: 1 },
      ], { duration });
    }
    closeRef.current?.focus({ preventScroll: true });
  }, []);

  useEffect(() => {
    if (!openOnMount) return;
    const frame = window.requestAnimationFrame(show);
    return () => window.cancelAnimationFrame(frame);
  }, [openOnMount, show]);

  useEffect(() => {
    if (!open) return;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = overflow; };
  }, [open]);

  useEffect(() => () => {
    if (exitTimer.current !== undefined) window.clearTimeout(exitTimer.current);
    entrance.current?.cancel();
    exit.current?.cancel();
  }, []);

  function resetGrip() {
    grip.current = null;
    const panel = panelRef.current;
    if (panel) {
      delete panel.dataset.vxGrabbed;
      panel.style.removeProperty("--vx-storage-drag");
    }
  }

  function finishClosing() {
    if (exitTimer.current !== undefined) window.clearTimeout(exitTimer.current);
    exitTimer.current = undefined;
    const closing = exit.current;
    exit.current = null;
    dialogRef.current?.close();
    closing?.cancel();
  }

  function close(instant = false) {
    const dialog = dialogRef.current;
    const panel = panelRef.current;
    if (!dialog?.open || (!instant && exit.current)) return;
    const duration = !instant && panel ? sheetMotionMs(panel, "--vx-sheet-out") : 0;
    if (!panel || !duration) {
      resetGrip();
      finishClosing();
      return;
    }
    // Continue from the current frame, even if Escape or a swipe interrupts entry.
    const rendered = getComputedStyle(panel);
    const transform = rendered.transform;
    const opacity = rendered.opacity;
    entrance.current?.cancel();
    dialog.dataset.vxLeaving = "";
    const closing = panel.animate([
      { transform, opacity },
      { transform: "translateY(230px) scale(.974)", opacity: 0 },
    ], { duration, easing: "cubic-bezier(.43,.04,.8,.35)", fill: "forwards" });
    exit.current = closing;
    resetGrip();
    const finish = () => { if (exit.current === closing) finishClosing(); };
    void closing.finished.then(finish, () => {});
    exitTimer.current = window.setTimeout(finish, duration + 50);
  }

  function onClose() {
    entrance.current?.cancel();
    entrance.current = null;
    exit.current?.cancel();
    exit.current = null;
    if (exitTimer.current !== undefined) window.clearTimeout(exitTimer.current);
    exitTimer.current = undefined;
    resetGrip();
    if (dialogRef.current) delete dialogRef.current.dataset.vxLeaving;
    setOpen(false);
    const opener = openerRef.current ?? fallbackRef.current?.querySelector("button");
    const scroll = scrollRef.current;
    const refocus = restoreFocus.current;
    window.requestAnimationFrame(() => {
      if (scroll?.element.isConnected) scroll.element.scrollTop = scroll.top;
      if (refocus && opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true });
    });
  }

  return (
    <div className="settings-storage-entry" ref={fallbackRef}>
      <TahoeSettingRow
        icon={<HardDrive size={17} strokeWidth={1.85} aria-hidden="true" />}
        title={t("พื้นที่จัดเก็บ")}
        description={t("ดูการใช้งานและโควตาพื้นที่คลาวด์")}
        descriptionBelow
        control={<ChevronRight size={17} aria-hidden="true" />}
        onClick={show}
      />
      <dialog
        ref={dialogRef}
        className="settings-storage-sheet"
        aria-labelledby={titleId}
        onClose={onClose}
        onCancel={(event) => { event.preventDefault(); close(); }}
        onKeyDown={(event) => {
          if (event.key === "Escape") { event.stopPropagation(); event.preventDefault(); close(); }
        }}
        onPointerDown={(event) => { backdropDown.current = event.target === event.currentTarget; }}
        onClick={(event) => {
          if (backdropDown.current && event.target === event.currentTarget) close();
          backdropDown.current = false;
        }}
      >
        <section className="settings-storage-sheet-panel" ref={panelRef}>
          <div
            className="settings-storage-grip-area"
            aria-hidden="true"
            onPointerDown={(event) => {
              if (event.button !== 0 || grip.current || exit.current) return;
              grip.current = { pointerId: event.pointerId, y: event.clientY };
              event.currentTarget.setPointerCapture(event.pointerId);
              const panel = panelRef.current;
              if (panel && sheetMotionMs(panel, "--vx-sheet-in")) {
                entrance.current?.cancel();
                panel.dataset.vxGrabbed = "";
              }
            }}
            onPointerMove={(event) => {
              const active = grip.current;
              const panel = panelRef.current;
              if (active?.pointerId !== event.pointerId || !panel?.hasAttribute("data-vx-grabbed")) return;
              panel.style.setProperty("--vx-storage-drag", Math.max(0, Math.min(165, event.clientY - active.y)) + "px");
            }}
            onPointerUp={(event) => {
              const active = grip.current;
              if (active?.pointerId !== event.pointerId) return;
              if (event.clientY - active.y >= 45) close();
              resetGrip();
            }}
            onPointerCancel={resetGrip}
            onLostPointerCapture={resetGrip}
          ><span /></div>
          <header className="settings-storage-sheet-head">
            <h2 id={titleId}>{t("พื้นที่จัดเก็บ")}</h2>
            <button type="button" ref={closeRef} aria-label={t("ปิดพื้นที่จัดเก็บ")} onClick={() => close()}><X size={19} aria-hidden="true" /></button>
          </header>
          <div className="settings-storage-sheet-body">
            {open && <StorageStatus account={account} onRequestSelected={onRequestSelected ? () => {
              restoreFocus.current = false;
              close(true);
              onRequestSelected();
            } : undefined} />}
          </div>
        </section>
      </dialog>
    </div>
  );
}
