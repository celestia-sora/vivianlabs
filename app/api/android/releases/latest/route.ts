import { requireAuthorizedUser } from "@/lib/auth/server";
import { makeVivianAndroidReleaseRoute } from "@/lib/android-release";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET(request:Request) {
  return makeVivianAndroidReleaseRoute(requireAuthorizedUser)(request,{kind:"latest"});
}
