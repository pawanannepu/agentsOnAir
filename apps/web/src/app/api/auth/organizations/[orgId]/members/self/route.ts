import { proxyAuthenticatedBff } from "@/lib/bff";

export async function DELETE(
  req: Request,
  context: { params: Promise<{ orgId: string }> }
) {
  const { orgId } = await context.params;
  return proxyAuthenticatedBff(
    req,
    `/api/v1/organizations/${encodeURIComponent(orgId)}/members/self`,
    { method: "DELETE" }
  );
}
