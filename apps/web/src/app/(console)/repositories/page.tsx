import { requireConsoleOrg } from "@/lib/auth-server";
import { RepositoriesView } from "./repositories-view";

export default async function RepositoriesPage() {
  const session = await requireConsoleOrg();
  return <RepositoriesView canLoadFromApi isAdmin={session.isAdmin} />;
}
