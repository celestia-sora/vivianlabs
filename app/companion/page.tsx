import { redirect } from "next/navigation";
import Companion from "../companion";

export const dynamic = "force-dynamic";

export default async function CompanionPage({ searchParams }: {
  searchParams: Promise<{ panel?: string | string[]; section?: string | string[] }>;
}) {
  const { panel, section } = await searchParams;
  // Settings owns both editors; keep prior links working without mounting an overlay.
  const activePanel = Array.isArray(panel) ? panel[0] : panel;
  if (activePanel === "scenes" || activePanel === "character") {
    const query = new URLSearchParams({ panel: activePanel });
    if (activePanel === "scenes" && (Array.isArray(section) ? section[0] : section) === "personality") {
      query.set("section", "personality");
    }
    redirect("/setting?" + query.toString());
  }

  return <Companion accountEmail="" accountId="web" />;
}
