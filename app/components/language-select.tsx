"use client";

import { Select } from "@base-ui/react/select";
import { Check, ChevronsUpDown } from "lucide-react";

const collisionAvoidance = { side: "flip", align: "shift", fallbackAxisSide: "none" } as const;

export function LanguageSelect<Value extends string>({ kind, label, value, options, onChange }: {
  kind: "app" | "reply";
  label: string;
  value: Value;
  options: ReadonlyArray<{ value: Value; label: string }>;
  onChange: (next: Value) => void;
}) {
  const isApp = kind === "app";
  return (
    <div {...(isApp ? { "data-app-language": "" } : { "data-reply-language": "" })}>
      <Select.Root items={options} value={value} onValueChange={(next) => { if (next !== null) onChange(next); }} modal={false}>
        <Select.Trigger className="tahoe-select-trigger" aria-label={label}>
          <Select.Value className="tahoe-select-label" />
          <Select.Icon render={<ChevronsUpDown size={15} strokeWidth={1.85} className="tahoe-select-chevron" aria-hidden="true" />} />
        </Select.Trigger>
        {/* Settings scrolls inside overflow-hidden panels; keep the popup in the viewport instead. */}
        <Select.Portal>
          <Select.Positioner className="vivian-language-positioner" positionMethod="fixed" align="end" sideOffset={6}
            collisionPadding={12} collisionAvoidance={collisionAvoidance} alignItemWithTrigger={false}>
            <Select.Popup className="vivian-language-popup">
              <Select.List className="vivian-language-list" {...(isApp ? { "data-app-language-options": "" } : { "data-reply-language-options": "" })} aria-label={label}>
                {options.map((language) => (
                  <Select.Item key={language.value} value={language.value} data-reply-language-option={isApp ? undefined : language.value} className="vivian-language-option">
                    <span className="vivian-language-check" aria-hidden="true">
                      <Select.ItemIndicator><Check size={15} strokeWidth={2.4} /></Select.ItemIndicator>
                    </span>
                    <Select.ItemText>{language.label}</Select.ItemText>
                  </Select.Item>
                ))}
              </Select.List>
            </Select.Popup>
          </Select.Positioner>
        </Select.Portal>
      </Select.Root>
    </div>
  );
}
