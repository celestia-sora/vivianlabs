"use client";

import { ChoiceSelect, type ChoiceOption } from "./choice-select";

import { useId, type ReactNode } from "react";
import {
  HardDrive,
  Image as ImageIcon,
  SlidersHorizontal,
  Sparkles,
  UserRound,
  Volume2,
} from "lucide-react";

export type SettingsPanelKey =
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

export function TahoeSelect<T extends string>({ value, options, onChange, ariaLabel, disabled, className }: {
  value: T;
  options: ReadonlyArray<ChoiceOption<T>>;
  onChange: (next: T) => void;
  ariaLabel: string;
  disabled?: boolean;
  className?: string;
}) {
  return (
    <div className={`tahoe-select ${className ?? ""}`}>
      <ChoiceSelect label={ariaLabel} value={value} options={options} onChange={onChange} disabled={disabled} />
    </div>
  );
}
