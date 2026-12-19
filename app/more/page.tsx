import { redirect } from "next/navigation";

export const dynamic = "force-dynamic";

export default function More(): React.JSX.Element {
  redirect("/setting");
}
