import * as React from "react";
import { redirect } from "next/navigation";
import { getServerAccessClaims } from "@/lib/auth-server";
import { getAgentServerUrl } from "@/lib/bff";
import {
  OnboardingOrganizationClient,
  type PendingInviteItem,
} from "./onboarding-client";

async function OrganizationOnboardingContent() {
  const { claims, hasRefreshCookie, accessToken } =
    await getServerAccessClaims();

  if (!claims || !accessToken) {
    if (hasRefreshCookie) {
      redirect("/api/auth/refresh?redirect_url=%2Fonboarding%2Forganization");
    }
    redirect("/sign-in");
  }

  let liveOrgs: Array<{ id: string }> = [];
  let pendingInvites: PendingInviteItem[] = [];

  try {
    const [orgsRes, invitesRes] = await Promise.all([
      fetch(`${getAgentServerUrl()}/api/v1/organizations`, {
        headers: { Authorization: `Bearer ${accessToken}` },
        cache: "no-store",
      }),
      fetch(`${getAgentServerUrl()}/api/v1/invitations/pending`, {
        headers: { Authorization: `Bearer ${accessToken}` },
        cache: "no-store",
      }),
    ]);

    if (orgsRes.ok) {
      const data = (await orgsRes.json()) as {
        organizations?: Array<{ id: string }>;
      };
      liveOrgs = Array.isArray(data.organizations) ? data.organizations : [];
    }
    if (invitesRes.ok) {
      const data = (await invitesRes.json()) as {
        invitations?: PendingInviteItem[];
      };
      pendingInvites = Array.isArray(data.invitations) ? data.invitations : [];
    }
  } catch {
    // Render onboarding form if backend check temporarily fails
  }

  if (claims.orgId && liveOrgs.some((org) => org.id === claims.orgId)) {
    redirect("/tasks");
  }

  if (!claims.orgId && liveOrgs.length > 0) {
    redirect("/api/auth/refresh?redirect_url=%2Ftasks");
  }

  return (
    <OnboardingOrganizationClient
      userEmail={claims.email || claims.username || "your account"}
      pendingInvites={pendingInvites}
    />
  );
}

export default function OrganizationOnboardingPage() {
  return (
    <div className="w-full space-y-6">
      <div className="space-y-3">
        <h1 className="font-display text-[2.3rem] text-foreground sm:text-[2.6rem]">
          Set up your organization
        </h1>
        <p className="max-w-sm text-sm leading-relaxed text-muted-foreground">
          Every repository, sandbox run, and audit log is isolated per local
          organization.
        </p>
      </div>

      <React.Suspense
        fallback={
          <div className="h-72 w-full rounded-xl border border-border bg-card animate-pulse" />
        }
      >
        <OrganizationOnboardingContent />
      </React.Suspense>
    </div>
  );
}
