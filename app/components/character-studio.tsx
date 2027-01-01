"use client";

import { Drawer } from "@base-ui/react/drawer";
import { ChoiceDrawerContent } from "./choice-drawer";
import { useVivianLocale } from "@/lib/i18n/client";
import { CHARACTER_MESSAGES } from "./character-studio.messages";

import { ArrowLeft, Box, Check, Ellipsis, Focus, Hand, Minus, Phone, Plus, RotateCcw, Smile, UserRound } from "lucide-react";
import Link from "next/link";
import { useEffect, useId, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import { hapticFeedback } from "@/lib/haptics";
import { bindAvatarPreviewHold } from "./avatar-preview-hold";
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
  const { t } = useVivianLocale(CHARACTER_MESSAGES);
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
        <Link className="character-studio-icon-button" href="/companion" replace aria-label={t("กลับไปหน้า Companion")}>
          <ArrowLeft size={21} aria-hidden="true" />
        </Link>
        <div className="character-studio-title">
          <span aria-hidden="true">{t("VIVIAN STUDIO")}</span>
          <h1 ref={heading} id={id + "-heading"} tabIndex={-1}>{t("ตัวละคร")}</h1>
        </div>
        <button className="character-studio-icon-button" type="button" onClick={onCall} aria-label={t("โทรหา Vivian")}>
          <Phone size={20} aria-hidden="true" />
        </button>
      </header>
      <div className="character-studio-controls">
        <div className="character-studio-modes" role="group" aria-label={t("โหมดตัวละคร")}>
          <button type="button" aria-pressed={avatarMode === "live2d"} onClick={() => onModeChange("live2d")}>Live2D</button>
          <button type="button" aria-pressed={avatarMode === "3d"} onClick={() => onModeChange("3d")}>3D (VRM / FBX)</button>
        </div>
        <div className="character-studio-tabs" role="tablist" aria-label={t("ปรับตัวละคร")}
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
              {toolId === "outfit" && avatarMode === "3d" ? t("โมเดล 3D") : t(label)}
            </button>
          ))}
        </div>
        <p className="character-studio-inspector-hint">{t("ลากเพื่อย้าย · ถ่างนิ้วเพื่อซูม · กดค้างเพื่อเปิดเมนู")}</p>
        {importing && (
          <div className="character-studio-progress" role="progressbar" aria-label={t("กำลังนำเข้าโมเดล")} aria-valuenow={progress ?? undefined}>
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
  const { t } = useVivianLocale(CHARACTER_MESSAGES);
  const actions = useRef<HTMLDivElement>(null);
  const restore = useRef<HTMLElement | null>(null);
  const selectedTool = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!active) return;
    const stage = actions.current?.closest<HTMLElement>("[data-character-preview]");
    if (!stage) return;
    return bindAvatarPreviewHold(stage, {
      onOpen({ source }) {
        restore.current = stage;
        if (source !== "hold") setOpen(true);
      },
      onRelease() {
        hapticFeedback();
        setOpen(true);
      },
      onBlur() { setOpen(false); },
    });
  }, [active]);

  function menuKey(event: ReactKeyboardEvent<HTMLDivElement>) {
    const items = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)'));
    const current = items.indexOf(document.activeElement as HTMLButtonElement);
    const next = event.key === "Home" ? 0 : event.key === "End" ? items.length - 1
      : event.key === "ArrowDown" ? (current + 1) % items.length
      : event.key === "ArrowUp" ? (current - 1 + items.length) % items.length : -1;
    if (next < 0) return;
    event.preventDefault();
    items[next]?.focus();
  }

  return (
    <div ref={actions} className="character-studio-preview-actions">
      <div className="character-studio-preview-tag"><span aria-hidden="true" />{canTransform ? t("พรีวิวสด") : t("พรีวิวตัวละคร")}</div>
      {!hasModel && !loading && (
        <div className="character-studio-preview-empty">
          <UserRound size={24} aria-hidden="true" />
          <strong>{t("ยังไม่ได้เลือกโมเดล")}</strong>
          <span>{t("เลือกโมเดลในแถบปรับแต่งเพื่อดูที่นี่")}</span>
        </div>
      )}
      <Drawer.Root open={active && open} onOpenChange={setOpen}>
        <Drawer.Trigger type="button" className="character-studio-icon-button character-studio-options" aria-label={t("ตัวเลือกพรีวิว")}
          onClick={event => { restore.current = event.currentTarget; }}>
          <Ellipsis size={22} aria-hidden="true" />
        </Drawer.Trigger>
        <ChoiceDrawerContent title={t("ตัวเลือกพรีวิว")} initialFocus={selectedTool} finalFocus={restore}>
          <div role="menu" aria-label={t("ตัวเลือกพรีวิว")} className="vivian-drawer-list" onKeyDown={menuKey}>
            {TOOLS.map(({ id, label, Icon }) => (
              <Drawer.Close key={id} type="button" role="menuitem" className="vivian-drawer-option"
                ref={id === tab ? selectedTool : undefined} aria-current={id === tab || undefined}
                onClick={() => onTabChange(id)}>
                <span className="vivian-choice-icon-label"><Icon size={17} aria-hidden="true" />{t(label)}</span>
                {id === tab && <Check size={17} aria-hidden="true" />}
              </Drawer.Close>
            ))}
            <Drawer.Close type="button" role="menuitem" className="vivian-drawer-option" disabled={!canTransform} onClick={onReset}>
              <span className="vivian-choice-icon-label"><RotateCcw size={17} aria-hidden="true" />{t("รีเซ็ตมุมพรีวิว")}</span>
            </Drawer.Close>
          </div>
        </ChoiceDrawerContent>
      </Drawer.Root>
      <div className="character-studio-view-tools" role="group" aria-label={t("ปรับมุมพรีวิว")}>
        <button type="button" aria-label={t("ซูมออก")} onClick={() => onZoom(-1)} disabled={!canTransform}><Minus size={18} aria-hidden="true" /></button>
        <button type="button" aria-label={t("รีเซ็ตมุมพรีวิว")} onClick={onReset} disabled={!canTransform}><Focus size={18} aria-hidden="true" /></button>
        <button type="button" aria-label={t("ซูมเข้า")} onClick={() => onZoom(1)} disabled={!canTransform}><Plus size={18} aria-hidden="true" /></button>
      </div>
      <p className="character-studio-preview-hint">{t("ลากเพื่อย้าย ·")}{" "}<span className="character-studio-wheel-hint">{t("เลื่อนล้อเพื่อซูม · คลิกขวาเพื่อเปิดเมนู")}</span><span className="character-studio-touch-hint">{t("ถ่างนิ้วเพื่อซูม · กดค้างเพื่อเปิดเมนู")}</span></p>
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
