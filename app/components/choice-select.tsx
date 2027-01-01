"use client";

import { Drawer } from "@base-ui/react/drawer";
import { Check, ChevronDown } from "lucide-react";
import { useRef, type KeyboardEvent } from "react";
import { ChoiceDrawerContent } from "./choice-drawer";

export interface ChoiceOption<Value extends string> {
  value: Value;
  label: string;
  lang?: string;
}

export function ChoiceSelect<Value extends string>({
  label, value, options, onChange, disabled, languageKind,
}: {
  label: string;
  value: Value;
  options: ReadonlyArray<ChoiceOption<Value>>;
  onChange: (value: Value) => void;
  disabled?: boolean;
  languageKind?: "app" | "reply";
}) {
  const selectedRef = useRef<HTMLButtonElement>(null);
  const current = options.find(option => option.value === value) ?? options[0];

  function moveFocus(event: KeyboardEvent<HTMLDivElement>) {
    if (!["ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)) return;
    const items = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="option"]'));
    if (!items.length) return;
    const index = items.indexOf(document.activeElement as HTMLButtonElement);
    const next = event.key === "Home" ? 0 : event.key === "End" ? items.length - 1
      : (index + (event.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
    event.preventDefault();
    items[next].focus();
  }

  return (
    <Drawer.Root>
      <Drawer.Trigger type="button" role="combobox" aria-haspopup="dialog" className="vivian-choice-trigger" aria-label={label} disabled={disabled || !options.length}
        onKeyDown={event => {
          if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
          event.preventDefault();
          event.currentTarget.click();
        }}>
        <span className="tahoe-select-label" lang={current?.lang}>{current?.label}</span>
        <ChevronDown size={15} className="vivian-choice-chevron" aria-hidden="true" />
      </Drawer.Trigger>
      <ChoiceDrawerContent title={label} initialFocus={selectedRef}>
        <div role="listbox" className="vivian-drawer-list" aria-label={label} onKeyDown={moveFocus}
          data-app-language-options={languageKind === "app" ? "" : undefined}
          data-reply-language-options={languageKind === "reply" ? "" : undefined}>
          {options.map(option => (
            <Drawer.Close key={option.value} role="option" type="button" aria-selected={option.value === value}
              ref={option === current ? selectedRef : undefined}
              data-reply-language-option={languageKind === "reply" ? option.value : undefined}
              className="vivian-drawer-option"
              onClick={() => { if (option.value !== value) onChange(option.value); }}>
              <span lang={option.lang}>{option.label}</span>
              {option.value === value && <Check size={17} aria-hidden="true" />}
            </Drawer.Close>
          ))}
        </div>
      </ChoiceDrawerContent>
    </Drawer.Root>
  );
}
