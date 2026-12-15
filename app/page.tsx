import HomeView from "./shell/home";

export const dynamic = "force-dynamic";

// client gates on localStorage token and bounces to /login -> vivianAuth
export default function Home(): React.JSX.Element {
  return <HomeView />;
}
