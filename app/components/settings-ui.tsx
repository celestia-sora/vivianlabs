"use client";

import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import {
  Check,
  ChevronsUpDown,
  HardDrive,
  Image as ImageIcon,
  MessageSquare,
  SlidersHorizontal,
  Sparkles,
  UserRound,
  Volume2,
} from "lucide-react";

export type SettingsPanelKey =
  | "conversations"
  | "memories"
  | "character"
  | "scenes"
  | "voice"
  | "status"
  | "settings";

export function TahoeNavIcon({
  panel,
  size = 17,
}: {
  panel: SettingsPanelKey;
  size?: number;
}) {
  const props = { size, strokeWidth: 1.85, "aria-hidden": true as const };
  switch (panel) {
    case "conversations":
      return <MessageSquare {...props} />;
    case "memories":
      return <Sparkles {...props} />;
    case "character":
      return <UserRound {...props} />;
    case "scenes":
      return <ImageIcon {...props} />;
    case "voice":
      return <Volume2 {...props} />;
    case "status":
      return <HardDrive {...props} />;
    case "settings":
      return <SlidersHorizontal {...props} />;
  }
}

export function TahoeToggle({
  checked,
  disabled,
  label,
  onChange,
}: {
  checked: boolean;
  disabled?: boolean;
  label: string;
  onChange: () => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      className={`tahoe-toggle${checked ? " is-checked" : ""}`}
      onClick={onChange}
    >
      <span className="tahoe-toggle-thumb" aria-hidden="true" />
    </button>
  );
}

export function TahoeSection({
  title,
  description,
  children,
  className = "",
}: {
  title?: string;
  description?: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={`tahoe-section ${className}`.trim()}>
      {(title || description) && (
        <header className="tahoe-section-header">
          {title && <h3>{title}</h3>}
          {description && <p>{description}</p>}
        </header>
      )}
      <div className="tahoe-group">{children}</div>
    </section>
  );
}

export function TahoeSettingRow({
  icon,
  title,
  description,
  descriptionBelow,
  control,
  onClick,
  disabled,
}: {
  icon?: ReactNode;
  title: string;
  description?: string;
  descriptionBelow?: boolean;
  control?: ReactNode;
  onClick?: () => void;
  disabled?: boolean;
}) {
  const helperId = useId();
  const helper = descriptionBelow ? description : undefined;
  const inline = helper ? undefined : description;

  const row = onClick ? (
    <button type="button" className="tahoe-row is-interactive" onClick={onClick} disabled={disabled} aria-describedby={helper ? helperId : undefined}>
      {icon && <span className="tahoe-row-icon" aria-hidden="true">{icon}</span>}
      <span className="tahoe-row-copy">
        <strong>{title}</strong>
        {inline && <small>{inline}</small>}
      </span>
      {control && <span className="tahoe-row-control">{control}</span>}
    </button>
  ) : (
    <div className="tahoe-row">
      {icon && <span className="tahoe-row-icon" aria-hidden="true">{icon}</span>}
      <div className="tahoe-row-copy">
        <strong>{title}</strong>
        {inline && <small>{inline}</small>}
      </div>
      {control && <div className="tahoe-row-control">{control}</div>}
    </div>
  );

  return helper ? <div className="tahoe-row-wrap">{row}<p id={helperId} className="tahoe-row-help">{helper}</p></div> : row;
}

export interface TahoeSelectOption<T extends string = string> {
  value: T;
  label: string;
}

export function TahoeSelect<T extends string = string>({
  value,
  options,
  onChange,
  ariaLabel,
  disabled,
  className = "",
}: {
  value: T;
  options: ReadonlyArray<TahoeSelectOption<T>>;
  onChange: (next: T) => void;
  ariaLabel?: string;
  disabled?: boolean;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const listboxId = useId();
  const activeOption = options.find((opt) => opt.value === value) ?? options[0];

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (target instanceof Node && rootRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [open]);

  function handleTriggerKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    if (disabled) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (!open) {
        setOpen(true);
        return;
      }
      const currentIdx = Math.max(0, options.findIndex((opt) => opt.value === value));
      const delta = event.key === "ArrowDown" ? 1 : -1;
      const nextIdx = (currentIdx + delta + options.length) % options.length;
      const next = options[nextIdx];
      if (next) onChange(next.value);
    }
  }

  return (
    <div ref={rootRef} className={`tahoe-select ${open ? "is-open" : ""} ${className}`.trim()}>
      <button
        ref={triggerRef}
        type="button"
        className="tahoe-select-trigger"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listboxId : undefined}
        aria-label={ariaLabel}
        disabled={disabled}
        onClick={() => setOpen((prev) => !prev)}
        onKeyDown={handleTriggerKeyDown}
      >
        <span className="tahoe-select-label">{activeOption?.label ?? ""}</span>
        <ChevronsUpDown size={15} strokeWidth={1.85} className="tahoe-select-chevron" aria-hidden="true" />
      </button>
      {open && (
        <div id={listboxId} role="listbox" aria-label={ariaLabel} className="tahoe-select-popover">
          {options.map((option) => {
            const selected = option.value === value;
            return (
              <button
                key={option.value}
                type="button"
                role="option"
                aria-selected={selected}
                className={`tahoe-select-option${selected ? " is-selected" : ""}`}
                onClick={() => {
                  onChange(option.value);
                  setOpen(false);
                  triggerRef.current?.focus();
                }}
              >
                <span className="tahoe-select-check" aria-hidden="true">
                  {selected ? <Check size={14} strokeWidth={2.4} /> : null}
                </span>
                <span>{option.label}</span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

