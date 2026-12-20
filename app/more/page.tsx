import {config} from "@/lib/google-tasks/policy";
import MoreView from "../shell/more";
import { config as workspaceConfig } from "@/lib/google-workspace-prod/policy";
import { type Product } from "@/lib/google-workspace-prod/services";

export const dynamic = "force-dynamic";

export default function Page() {
  const products: Product[] = ["calendar","gmail"];
  return <MoreView tasksPilot={!!config()} workspacePilots={products.filter((product)=>!!workspaceConfig(product))} />;
}
