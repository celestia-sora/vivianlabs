"use client";

import { Drawer } from "@base-ui/react/drawer";
import { X } from "lucide-react";
import type { ReactNode } from "react";
import { useVivianLocale } from "@/lib/i18n/client";
import { SHELL_MESSAGES } from "@/lib/i18n/shell";

export function ChoiceDrawerContent({ title, children, initialFocus, finalFocus }: {
  title: string;
  children: ReactNode;
  initialFocus?: Drawer.Popup.Props["initialFocus"];
  finalFocus?: Drawer.Popup.Props["finalFocus"];
}) {
  const { t } = useVivianLocale(SHELL_MESSAGES);
  return (
    <Drawer.Portal>
      <Drawer.Backdrop className="vivian-drawer-backdrop" />
      <Drawer.Viewport className="vivian-drawer-viewport">
        <Drawer.Popup className="vivian-choice-drawer" initialFocus={initialFocus} finalFocus={finalFocus}>
          <Drawer.Content className="vivian-drawer-content">
            <header className="vivian-drawer-heading">
              <Drawer.Title>{title}</Drawer.Title>
              <Drawer.Close className="vivian-drawer-close" aria-label={t("Close menu")}><X size={19} aria-hidden="true" /></Drawer.Close>
            </header>
            {children}
          </Drawer.Content>
        </Drawer.Popup>
      </Drawer.Viewport>
    </Drawer.Portal>
  );
}
