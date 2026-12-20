"use client";

import { useVivianLocale } from "@/lib/i18n/client";
import { AUTH_MESSAGES } from "@/lib/i18n/auth";
import AuthLanguage from "@/app/shell/auth-language";

const LOGIN_URL = "https://vivianauth.celestiasora.workers.dev/login";

export default function AccessDeniedPage(): React.JSX.Element {
  const { t } = useVivianLocale(AUTH_MESSAGES);
  return (
    <main className="vs-auth">
      <section className="vs-auth-card">
        <div aria-hidden="true" className="vs-auth-icon">🔒</div>
        <h1>{t("เข้าบัญชีนี้ยังไม่ได้แฮะ")}</h1>
        <p className="vs-auth-copy">
          {t("Vivian ให้เข้าเฉพาะบัญชีที่ยืนยันอีเมลเรียบร้อยแล้วเท่านั้นน้า (บัญชีแบบ Guest เข้าไม่ได้อะ) ลองไปกดยืนยันอีเมล หรือสลับล็อกอินอีกบัญชีดูนะ!")}
        </p>
        <a href={LOGIN_URL} className="vs-auth-action">
          {t("กลับไปหน้าล็อกอิน")}
        </a>
        <AuthLanguage />
      </section>
    </main>
  );
}
