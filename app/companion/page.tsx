import { redirect } from "next/navigation";
import Companion from "../companion";

export const dynamic = "force-dynamic";

export default async function CompanionPage({ searchParams }: {
  searchParams: Promise<{ panel?: string | string[]; section?: string | string[] }>;
}) {
  const { panel, section } = await searchParams;
  // Keep bookmarked Scenes links working without mounting the Companion overlay.
  if ((Array.isArray(panel) ? panel[0] : panel) === "scenes") {
    const query = new URLSearchParams({ panel: "scenes" });
    if ((Array.isArray(section) ? section[0] : section) === "personality") query.set("section", "personality");
    redirect("/setting?" + query.toString());
  }

  return <Companion accountEmail="" accountId="web" />;
}
