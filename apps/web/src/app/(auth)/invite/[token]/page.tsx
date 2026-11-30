import * as React from "react";
import { getServerAccessClaims } from "@/lib/auth-server";
import { getAgentServerUrl } from "@/lib/bff";
import { InviteAcceptClient, type InvitePreviewData } from "./invite-client";

async function InviteContent({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  const [{ claims }, previewRes] = await Promise.all([
    getServerAccessClaims(),
    fetch(
      `${getAgentServerUrl()}/api/v1/invitations/${encodeURIComponent(token)}`,
      {
        cache: "no-store",
      }
    ).catch(() => null),
  ]);

  const preview: InvitePreviewData | null =
    previewRes && previewRes.ok
      ? ((await previewRes.json()) as InvitePreviewData)
      : null;

  return (
    <InviteAcceptClient
      token={token}
      preview={preview}
      signedInEmail={claims?.email ?? null}
      signedInUsername={claims?.username ?? null}
    />
  );
}

export default function InvitePage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  return (
    <React.Suspense
      fallback={
        <div className="h-64 w-full rounded-xl border border-border bg-card animate-pulse" />
      }
    >
      <InviteContent params={params} />
    </React.Suspense>
  );
}
