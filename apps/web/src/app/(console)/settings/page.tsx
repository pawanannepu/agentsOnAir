import { requireConsoleOrg } from "@/lib/auth-server";
import { SettingsView } from "./settings-view";

export default async function SettingsPage() {
  const session = await requireConsoleOrg();
  return (
    <SettingsView
      key={session.orgId}
      canPersistToApi
      isAdmin={session.isAdmin}
      activeOrgId={session.orgId}
    />
  );
}
