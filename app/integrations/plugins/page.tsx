import type { Metadata } from "next";
import Plugins from "./plugins";

export const metadata:Metadata={title:"Plugins · Vivian",robots:{index:false,follow:false},referrer:"no-referrer"};

export default function PluginsPage(){
  return <Plugins/>;
}
