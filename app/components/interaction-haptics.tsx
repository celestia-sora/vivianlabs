"use client";

import { useEffect } from "react";
import { hapticFeedback } from "@/lib/haptics";

const pressTargets = [
  "button", "a[href]", "summary", "input:is([type=button],[type=submit],[type=reset],[type=image],[type=checkbox],[type=radio],[type=color],[type=file])",
  ":is([role=button],[role=link],[role=switch],[role=tab],[role=checkbox],[role=radio],[role=option],[role=menuitem],[role=menuitemcheckbox],[role=menuitemradio])",
  "[data-press-haptic]",
].join(",");

function canPulse(control: Element | null) {
  return control !== null
    && !control.closest("[inert], [aria-disabled=true], [data-haptic-off]")
    && !control.matches(":disabled");
}

/** One pulse for deliberate control activation, never for typing or replies. */
export function VivianInteractionHaptics() {
  useEffect(() => {
    if (typeof navigator.vibrate !== "function") return;
    function press(event: MouseEvent) {
      if (!event.isTrusted || event.button !== 0 || event.altKey || event.metaKey || event.ctrlKey || event.shiftKey) return;
      if (!(event.target instanceof Element)) return;
      const control = event.target.closest(pressTargets);
      if (canPulse(control)) hapticFeedback();
    }
    function change(event: Event) {
      // One pulse on commit, not for every slider step or focus on a selector.
      if (event.isTrusted && event.target instanceof Element
          && event.target.matches("select, input[type=range]") && canPulse(event.target)) hapticFeedback();
    }
    // A dialog/menu can stop bubbling without cancelling its button action.
    document.addEventListener("click", press, true);
    document.addEventListener("change", change, true);
    return () => {
      document.removeEventListener("click", press, true);
      document.removeEventListener("change", change, true);
    };
  }, []);
  return null;
}
