import { proxyAuthenticatedBff } from "@/lib/bff";

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  return proxyAuthenticatedBff(
    req,
    `/api/v1/invitations/pending/${encodeURIComponent(id)}/accept`,
    { method: "POST" }
  );
}
