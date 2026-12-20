"use client";

import { useEffect, useState, type ReactNode } from "react";
import { useVivianLocale } from "@/lib/i18n/client";
import { SHELL_MESSAGES } from "@/lib/i18n/shell";
import { authCallbackLoginTarget } from "@/lib/auth/callback";
import { LoadingPage } from "../components/loading-indicators";

export default function AuthCallbackGate({ children }: { children: ReactNode }) {
  const { t } = useVivianLocale(SHELL_MESSAGES);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const target = authCallbackLoginTarget(window.location.hash);
    if (target) {
      window.location.replace(target);
      return;
    }

    let cancelled = false;
    queueMicrotask(() => {
      if (!cancelled) setReady(true);
    });
    return () => { cancelled = true; };
  }, []);

  // Do not mount Shell (or start its authenticated requests) before a
  // fresh browser's callback reaches the login verification page.
  return ready ? children : <LoadingPage label={t("กำลังตรวจสอบการเข้าสู่ระบบ…")} />;
}
