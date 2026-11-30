import { proxyAuthenticatedBff } from "@/lib/bff";

export async function GET(req: Request) {
  return proxyAuthenticatedBff(req, "/api/v1/organizations", { method: "GET" });
}

export async function POST(req: Request) {
  return proxyAuthenticatedBff(req, "/api/v1/organizations", {
    method: "POST",
  });
}
