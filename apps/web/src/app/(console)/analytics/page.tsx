import { requireConsoleOrg } from "@/lib/auth-server";
import { AnalyticsView } from "./analytics-view";

export default async function AnalyticsPage() {
  await requireConsoleOrg();
  return <AnalyticsView canLoadFromApi />;
}
