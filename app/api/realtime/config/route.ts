import { requireApiAccess } from "@/lib/auth/server";

// realtime still uses public supabase env even though auth moved off supabase
export async function GET(request: Request) {
  const denied = await requireApiAccess(request);
  if (denied) return denied;
  const url = (process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL)?.trim();
  const publishableKey = (process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY)?.trim();
  if (!url || !publishableKey) {
    return Response.json(
      { configured: false, url: null, publishableKey: null },
      { status: 200, headers: { "Cache-Control": "private, no-store" } },
    );
  }
  return Response.json({ configured: true, url, publishableKey }, { headers: { "Cache-Control": "private, no-store" } });
}
