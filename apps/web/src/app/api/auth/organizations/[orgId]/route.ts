import { proxyAuthenticatedBff } from "@/lib/bff";

export async function PATCH(
  req: Request,
  context: { params: Promise<{ orgId: string }> }
) {
  const { orgId } = await context.params;
  return proxyAuthenticatedBff(
    req,
    `/api/v1/organizations/${encodeURIComponent(orgId)}`,
    { method: "PATCH" }
  );
}

export async function DELETE(
  req: Request,
  context: { params: Promise<{ orgId: string }> }
) {
  const { orgId } = await context.params;
  return proxyAuthenticatedBff(
    req,
    `/api/v1/organizations/${encodeURIComponent(orgId)}`,
    { method: "DELETE" }
  );
}
