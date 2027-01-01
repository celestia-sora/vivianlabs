"use client";

import { useRef } from "react";
import { AlertDialog } from "@base-ui/react/alert-dialog";

export function ConfirmAction({ title, description, cancel, disabled, onConfirm }: {
  title: string;
  description: string;
  cancel: string;
  disabled?: boolean;
  onConfirm: () => void;
}) {
  const cancelRef = useRef<HTMLButtonElement>(null);
  return (
    <AlertDialog.Root>
      <AlertDialog.Trigger disabled={disabled}>{title}</AlertDialog.Trigger>
      <AlertDialog.Portal>
        <AlertDialog.Backdrop className="vivian-drawer-backdrop" />
        <AlertDialog.Popup className="vivian-choice-drawer vivian-confirm" initialFocus={cancelRef}>
          <AlertDialog.Title>{title}</AlertDialog.Title>
          <AlertDialog.Description>{description}</AlertDialog.Description>
          <div className="vivian-confirm-actions">
            <AlertDialog.Close ref={cancelRef}>{cancel}</AlertDialog.Close>
            <AlertDialog.Close className="is-destructive" disabled={disabled} onClick={onConfirm}>{title}</AlertDialog.Close>
          </div>
        </AlertDialog.Popup>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}
