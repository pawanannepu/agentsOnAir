import { proxyAuthenticatedBff } from "@/lib/bff";

export async function POST(req: Request) {
  return proxyAuthenticatedBff(req, "/api/v1/organizations/switch", {
    method: "POST",
  });
}
