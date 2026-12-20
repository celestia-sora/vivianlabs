"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { useVivianLocale } from "@/lib/i18n/client";
import { AUTH_MESSAGES } from "@/lib/i18n/auth";
import { LoadingPage } from "./components/loading-indicators";

export default function HomeRedirect() {
  const { t } = useVivianLocale(AUTH_MESSAGES);
  const router = useRouter();
  useEffect(() => { router.replace("/chat"); }, [router]);
  return <LoadingPage label={t("กำลังเปิดแชต Vivian…")} />;
}
