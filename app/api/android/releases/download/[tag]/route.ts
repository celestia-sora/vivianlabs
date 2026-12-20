import { requireAuthorizedUser } from "@/lib/auth/server";
import { makeVivianAndroidReleaseRoute } from "@/lib/android-release";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;
export async function GET(request:Request,{params}:{params:Promise<{tag:string}>}) {
  return makeVivianAndroidReleaseRoute(requireAuthorizedUser)(request,{kind:"download",tag:(await params).tag});
}
