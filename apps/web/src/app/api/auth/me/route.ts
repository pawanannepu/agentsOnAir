import { proxyAuthenticatedBff } from "@/lib/bff";

export async function GET(req: Request) {
  return proxyAuthenticatedBff(req, "/api/v1/auth/me", { method: "GET" });
}

export async function PATCH(req: Request) {
  return proxyAuthenticatedBff(req, "/api/v1/auth/me", { method: "PATCH" });
}
