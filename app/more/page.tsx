import {config} from "@/lib/google-tasks/policy";
import MoreView from "../shell/more";

export const dynamic = "force-dynamic";

export default function Page() { return <MoreView tasksPilot={!!config()} />; }
