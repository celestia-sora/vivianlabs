"use client";

import { ChoiceSelect, type ChoiceOption } from "./choice-select";

export function LanguageSelect<Value extends string>({ kind, ...choice }: {
  kind: "app" | "reply";
  label: string;
  value: Value;
  options: ReadonlyArray<ChoiceOption<Value>>;
  onChange: (next: Value) => void;
}) {
  return (
    <div data-app-language={kind === "app" ? "" : undefined} data-reply-language={kind === "reply" ? "" : undefined}>
      <ChoiceSelect {...choice} languageKind={kind} />
    </div>
  );
}
