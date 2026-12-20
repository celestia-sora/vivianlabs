import { notFound } from "next/navigation";
import { config } from "@/lib/google-workspace-prod/policy";
import { productType } from "@/lib/google-workspace-prod/services";
import WorkspaceProductPage from "./workspace-product";
export const dynamic="force-dynamic";
export default async function Page({params}:{params:Promise<{product:string}>}) {
  const {product}=await params;
  if(!productType(product) || !config(product)) notFound();
  return <WorkspaceProductPage key={product} product={product}/>;
}
