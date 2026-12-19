import AuthCallbackGate from "./login/callback-gate";
import HomeRedirect from "./home-redirect";

export const dynamic = "force-dynamic";

export default function Home(): React.JSX.Element {
  return <AuthCallbackGate><HomeRedirect /></AuthCallbackGate>;
}
