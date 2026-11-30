import { proxyAuthenticatedBff } from "@/lib/bff";

export async function POST(
  req: Request,
  context: { params: Promise<{ token: string }> }
) {
  const { token } = await context.params;
  return proxyAuthenticatedBff(
    req,
    `/api/v1/invitations/${encodeURIComponent(token)}/accept`,
    { method: "POST" }
  );
}
