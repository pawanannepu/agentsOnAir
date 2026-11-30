import { proxyAuthenticatedBff } from "@/lib/bff";

export async function DELETE(req: Request) {
  return proxyAuthenticatedBff(req, "/api/v1/organizations/members/self", {
    method: "DELETE",
  });
}
