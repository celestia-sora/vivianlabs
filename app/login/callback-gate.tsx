"use client";

import { useEffect, useState, type ReactNode } from "react";
import { authCallbackLoginTarget } from "@/lib/auth/callback";
import { LoadingPage } from "../components/loading-indicators";

export default function AuthCallbackGate({ children }: { children: ReactNode }) {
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
  return ready ? children : <LoadingPage label="กำลังตรวจสอบการเข้าสู่ระบบ…" />;
}
