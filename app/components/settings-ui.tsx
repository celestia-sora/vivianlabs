"use client";

import type { ReactNode } from "react";
import {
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
  control,
  onClick,
  disabled,
}: {
  icon?: ReactNode;
  title: string;
  description?: string;
  control?: ReactNode;
  onClick?: () => void;
  disabled?: boolean;
}) {
  if (onClick) {
    return (
      <button
        type="button"
        className="tahoe-row is-interactive"
        onClick={onClick}
        disabled={disabled}
      >
        {icon && <span className="tahoe-row-icon" aria-hidden="true">{icon}</span>}
        <span className="tahoe-row-copy">
          <strong>{title}</strong>
          {description && <small>{description}</small>}
        </span>
        {control && <span className="tahoe-row-control">{control}</span>}
      </button>
    );
  }

  return (
    <div className="tahoe-row">
      {icon && <span className="tahoe-row-icon" aria-hidden="true">{icon}</span>}
      <div className="tahoe-row-copy">
        <strong>{title}</strong>
        {description && <small>{description}</small>}
      </div>
      {control && <div className="tahoe-row-control">{control}</div>}
    </div>
  );
}
