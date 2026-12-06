import { requireConsoleOrg } from "@/lib/auth-server";
import { HomeView } from "./home-view";

export default async function HomePage() {
  await requireConsoleOrg();
  return <HomeView canLoadFromApi />;
}
