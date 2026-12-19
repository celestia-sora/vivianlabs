"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { LoadingPage } from "./components/loading-indicators";

export default function HomeRedirect() {
  const router = useRouter();
  useEffect(() => { router.replace("/chat"); }, [router]);
  return <LoadingPage label="กำลังเปิดแชต Vivian…" />;
}
