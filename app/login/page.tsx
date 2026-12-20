"use client";

import { useEffect, useRef, useState } from "react";
import { useVivianLocale } from "@/lib/i18n/client";
import { AUTH_MESSAGES } from "@/lib/i18n/auth";
import AuthLanguage from "@/app/shell/auth-language";
import { parseAuthCallback } from "@/lib/auth/callback";
import { clearAuthToken, getAuthToken, isDevBypassLogin, setAuthToken } from "@/lib/auth/fetch";

const VIVIANAUTH_LOGIN_URL = "https://vivianauth.celestiasora.workers.dev/login";

type LoginPhase =
  | "checking"
  | "ready"
  | "logged_out"
  | "session_expired"
  | "verification_failed"
  | "storage_unavailable"
  | "auth_unavailable";

const PHASE_COPY: Record<
  Exclude<LoginPhase, "checking">,
  { icon: string; title: string; detail: string; primaryLabel: string; showRetry?: boolean }
> = {
  ready: {
    icon: "✨",
    title: "เข้าสู่ระบบ Vivian",
    detail: "กดปุ่มด้านล่างเพื่อไปยืนยันตัวตนและเข้าใช้งาน Vivian Labs ได้เลยนะ",
    primaryLabel: "เข้าสู่ระบบ",
  },
  logged_out: {
    icon: "👋",
    title: "ออกจากระบบเรียบร้อยแล้ว",
    detail: "ถ้าอยากกลับมาคุยกับ Vivian ต่อ ก็กดเข้าสู่ระบบใหม่ด้านล่างได้เลยนะ",
    primaryLabel: "เข้าสู่ระบบอีกครั้ง",
  },
  session_expired: {
    icon: "🔑",
    title: "เซสชันหมดอายุแล้วแฮะ",
    detail: "ระบบล้างเซสชันเก่าให้แล้วนะ จะไม่เด้งวนไปหน้าล็อกอินเอง กดปุ่มด้านล่างเมื่อพร้อมล็อกอินใหม่ได้เลย",
    primaryLabel: "เข้าสู่ระบบใหม่",
  },
  verification_failed: {
    icon: "⚠️",
    title: "ยืนยันการเข้าสู่ระบบไม่ผ่าน",
    detail: "โทเคนที่ได้รับมาใช้งานไม่ได้หรือหมดอายุแล้ว ลองกดเข้าสู่ระบบใหม่ หรือออกจากระบบที่หน้า Vivian Auth แล้วสลับบัญชีดูนะ",
    primaryLabel: "ลองเข้าสู่ระบบใหม่",
  },
  storage_unavailable: {
    icon: "🔒",
    title: "บันทึกสถานะล็อกอินไม่ได้แฮะ",
    detail: "เบราว์เซอร์บล็อกการจัดเก็บข้อมูล (เช่น โหมดส่วนตัวใน Safari หรือการตั้งค่าความเป็นส่วนตัว) ลองปิดโหมดส่วนตัวหรืออนุญาต Storage แล้วลองใหม่นะ",
    primaryLabel: "ไปหน้าล็อกอิน",
  },
  auth_unavailable: {
    icon: "☁️",
    title: "ระบบยืนยันตัวตนขัดข้องชั่วคราว",
    detail: "ตอนนี้เชื่อมต่อระบบยืนยันตัวตนไม่ได้ชั่วคราว ลองกดตรวจสอบอีกครั้งได้เลย โดยไม่ต้องล็อกอินใหม่",
    primaryLabel: "ไปหน้าล็อกอิน",
    showRetry: true,
  },
};

type VerifyOutcome = "ok" | "access_denied" | "unauthorized" | "unavailable";

async function verifySessionToken(token: string): Promise<VerifyOutcome> {
  try {
    const response = await fetch("/api/account", {
      headers: { Authorization: `Bearer ${token}` },
      cache: "no-store",
      signal: AbortSignal.timeout(10_000),
    });
    if (response.ok) return "ok";
    if (response.status === 403) return "access_denied";
    if (response.status === 401) return "unauthorized";
    return "unavailable";
  } catch {
    return "unavailable";
  }
}

// never auto-redirect back to vivianAuth on failure (avoids safari redirect loops)
export default function LoginPage(): React.JSX.Element {
  const { t } = useVivianLocale(AUTH_MESSAGES);
  const [phase, setPhase] = useState<LoginPhase>("checking");
  const initialCallback = useRef<ReturnType<typeof parseAuthCallback> | null>(null);

  useEffect(() => {
    let cancelled = false;
    const resolveOutcome = (outcome: VerifyOutcome, failurePhase: "session_expired" | "verification_failed") => {
      if (cancelled) return;
      if (outcome === "ok") {
        window.location.replace("/");
        return;
      }
      if (outcome === "access_denied") {
        clearAuthToken();
        window.location.replace("/access-denied");
        return;
      }
      if (outcome === "unauthorized") {
        clearAuthToken();
        setPhase(failurePhase);
        return;
      }
      setPhase("auth_unavailable");
    };

    const params = new URLSearchParams(window.location.search);
    const error = params.get("error");
    const loggedOut = params.get("logged_out") === "1";

    // Dev preview: NEXT_PUBLIC_DEV_BYPASS_LOGIN=true skips vivianAuth entirely.
    if (isDevBypassLogin() && !error && !loggedOut) {
      window.location.replace("/");
      return () => { cancelled = true; };
    }

    if (error === "access_denied") {
      clearAuthToken();
      window.location.replace("/access-denied");
      return;
    }

    // Keep the callback for this mount even after sanitizing browser history.
    // React may replay the effect before the first outcome has rendered.
    const callback = initialCallback.current ??= parseAuthCallback(window.location.hash);
    if (callback.kind !== "none" && window.location.hash) {
      window.history.replaceState(null, "", window.location.pathname);
    }

    if (callback.kind === "invalid" || error === "invalid_callback") {
      queueMicrotask(() => { if (!cancelled) setPhase("verification_failed"); });
      return () => { cancelled = true; };
    }

    if (callback.kind === "token") {
      if (!setAuthToken(callback.token)) {
        queueMicrotask(() => { if (!cancelled) setPhase("storage_unavailable"); });
        return () => { cancelled = true; };
      }
      void verifySessionToken(callback.token).then((outcome) => resolveOutcome(outcome, "verification_failed"));
      return () => { cancelled = true; };
    }

    if (error === "session_expired") {
      clearAuthToken();
      queueMicrotask(() => { if (!cancelled) setPhase("session_expired"); });
      return () => { cancelled = true; };
    }

    if (error === "storage_unavailable") {
      queueMicrotask(() => { if (!cancelled) setPhase("storage_unavailable"); });
      return () => { cancelled = true; };
    }

    if (error) {
      clearAuthToken();
      queueMicrotask(() => { if (!cancelled) setPhase("verification_failed"); });
      return () => { cancelled = true; };
    }

    if (loggedOut) {
      clearAuthToken();
      queueMicrotask(() => { if (!cancelled) setPhase("logged_out"); });
      return () => { cancelled = true; };
    }

    const existingToken = getAuthToken();
    if (existingToken) {
      void verifySessionToken(existingToken).then((outcome) => resolveOutcome(outcome, "session_expired"));
      return () => { cancelled = true; };
    }

    queueMicrotask(() => { if (!cancelled) setPhase("ready"); });
    return () => { cancelled = true; };
  }, []);

  if (phase === "checking") {
    return (
      <main className="vs-auth">
        <p role="status" style={{ fontSize: 16 }}>
          {t("แป๊บนะ กำลังเช็กการล็อกอินให้…")}
        </p>
      </main>
    );
  }

  const copy = PHASE_COPY[phase];

  return (
    <main className="vs-auth">
      <section className="vs-auth-card">
        <div aria-hidden="true" className="vs-auth-icon">
          {copy.icon}
        </div>
        <h1>{t(copy.title)}</h1>
        <p className="vs-auth-copy">{t(copy.detail)}</p>
        <div className="vs-auth-actions">
          {copy.showRetry && (
            <button
              type="button"
              onClick={() => {
                const token = getAuthToken();
                if (!token) {
                  setPhase("ready");
                  return;
                }
                setPhase("checking");
                void verifySessionToken(token).then((outcome) => {
                  if (outcome === "ok") {
                    window.location.replace("/");
                    return;
                  }
                  if (outcome === "access_denied") {
                    clearAuthToken();
                    window.location.replace("/access-denied");
                    return;
                  }
                  if (outcome === "unauthorized") {
                    clearAuthToken();
                    setPhase("session_expired");
                    return;
                  }
                  setPhase("auth_unavailable");
                });
              }}
              className="vs-auth-action is-secondary"
            >
              {t("ลองตรวจสอบอีกครั้ง")}
            </button>
          )}
          <a
            href={VIVIANAUTH_LOGIN_URL}
            className="vs-auth-action"
          >
            {t(copy.primaryLabel)}
          </a>
        </div>
        <AuthLanguage />
      </section>
    </main>
  );
}
