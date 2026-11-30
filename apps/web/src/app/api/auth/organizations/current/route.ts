import { proxyAuthenticatedBff } from "@/lib/bff";

export async function PATCH(req: Request) {
  return proxyAuthenticatedBff(req, "/api/v1/organizations/current", {
    method: "PATCH",
  });
}

export async function DELETE(req: Request) {
  return proxyAuthenticatedBff(req, "/api/v1/organizations/current", {
    method: "DELETE",
  });
}
