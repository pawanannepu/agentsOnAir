import {
  render,
  screen,
  act,
  waitFor,
  fireEvent,
  within,
} from "@testing-library/react";
import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import * as React from "react";
import { NextRequest } from "next/server";
import { SignJWT, generateKeyPair, exportSPKI } from "jose";

const mockRedirect = vi.fn((url: string) => {
  throw new Error(`NEXT_REDIRECT:${url}`);
});
const mockCookies = new Map<string, string>();
const mockHeaders = new Map<string, string>();

vi.mock("next/navigation", () => ({
  redirect: (url: string) => mockRedirect(url),
  usePathname: () => "/tasks",
  useRouter: () => ({
    push: vi.fn(),
    refresh: vi.fn(),
  }),
}));

vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) =>
      mockCookies.has(name) ? { value: mockCookies.get(name)! } : undefined,
  }),
  headers: async () => ({
    get: (name: string) => mockHeaders.get(name) ?? null,
  }),
}));

import { GET as healthGET } from "../src/app/api/health/route";
import {
  ACCESS_COOKIE,
  AuthConfigurationError,
  REFRESH_COOKIE,
  validateRedirectUrl,
} from "../src/lib/auth";
import { requireConsoleOrg } from "../src/lib/auth-server";
import proxy from "../src/proxy";
import { ConsoleLayout } from "../src/components/layout/console-layout";
import { Sidebar } from "../src/components/layout/sidebar";
import { SettingsView } from "../src/app/(console)/settings/settings-view";
import { BreadcrumbProvider } from "../src/components/layout/breadcrumb-context";
import { dispatchOrgForbiddenEvent } from "../src/lib/org-recovery";

const ORIGINAL_ENV = { ...process.env };

async function makeHs256Token(claims: {
  sub: string;
  session_id: string;
  org_id?: string | null;
  org_role?: string | null;
  email?: string;
  username?: string;
}): Promise<string> {
  const rawSecret =
    process.env.AUTH_SECRET || "dev-insecure-auth-secret-change-in-production";
  const secret = await globalThis.crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(rawSecret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  return await new SignJWT({
    session_id: claims.session_id,
    org_id: claims.org_id ?? null,
    org_role: claims.org_role ?? null,
    email: claims.email ?? "dev@example.com",
    username: claims.username ?? "dev_user",
  })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(claims.sub)
    .setIssuedAt()
    .setExpirationTime("15m")
    .sign(secret);
}

describe("Self-Hosted Authentication, Route Protection & Recovery UI", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockCookies.clear();
    mockHeaders.clear();
    process.env = { ...ORIGINAL_ENV };
    process.env.AUTH_SECRET = "test-secret-key-for-vitest-123456";
  });

  afterEach(() => {
    process.env = { ...ORIGINAL_ENV };
  });

  it("GET /api/health always returns 200 even without AUTH_JWT_PUBLIC_KEY in production (AC-1, AC-7)", async () => {
    vi.stubEnv("NODE_ENV", "production");
    delete process.env.AUTH_JWT_PUBLIC_KEY;

    const res = await healthGET();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "ok" });

    const req = new NextRequest("http://localhost:3000/api/health");
    const proxyRes = await proxy(req);
    expect(proxyRes?.status).toBe(200);
  });

  it("proxy.ts fails closed with HTTP 500 in production when AUTH_JWT_PUBLIC_KEY is missing (AC-1)", async () => {
    vi.stubEnv("NODE_ENV", "production");
    delete process.env.AUTH_JWT_PUBLIC_KEY;
    process.env.AUTH_SECRET = "prod-secret";

    const req = new NextRequest("http://localhost:3000/tasks");
    const res = await proxy(req);
    expect(res?.status).toBe(500);
    expect(await res?.json()).toMatchObject({ code: "auth_not_configured" });
  });

  it("proxy.ts redirects unauthenticated requests to /sign-in and bounces refreshable requests through /api/auth/refresh (AC-1)", async () => {
    vi.stubEnv("NODE_ENV", "test");

    const unauthReq = new NextRequest("http://localhost:3000/tasks");
    const unauthRes = await proxy(unauthReq);
    expect(unauthRes?.status).toBe(307);
    expect(unauthRes?.headers.get("location")).toContain(
      "/sign-in?redirect_url=%2Ftasks"
    );

    const refreshReq = new NextRequest("http://localhost:3000/tasks?tab=all", {
      headers: { cookie: `${REFRESH_COOKIE}=raw_refresh_tok` },
    });
    const refreshRes = await proxy(refreshReq);
    expect(refreshRes?.status).toBe(307);
    expect(refreshRes?.headers.get("location")).toContain(
      "/api/auth/refresh?redirect_url=%2Ftasks%3Ftab%3Dall"
    );
  });

  it("proxy.ts routes authenticated users with no org_id to /onboarding/organization and allows Ed25519 tokens in production (AC-1, AC-5)", async () => {
    vi.stubEnv("NODE_ENV", "production");
    const { publicKey, privateKey } = await generateKeyPair("EdDSA");
    process.env.AUTH_JWT_PUBLIC_KEY = await exportSPKI(publicKey);
    process.env.AUTH_SECRET = "prod-secret";

    const noOrgToken = await new SignJWT({
      session_id: "018f6c38-8921-7000-8000-000000000010",
      org_id: null,
      org_role: null,
    })
      .setProtectedHeader({ alg: "EdDSA" })
      .setSubject("018f6c38-8921-7000-8000-000000000001")
      .setIssuedAt()
      .setExpirationTime("15m")
      .sign(privateKey);

    const noOrgReq = new NextRequest("http://localhost:3000/tasks", {
      headers: { cookie: `${ACCESS_COOKIE}=${noOrgToken}` },
    });
    const noOrgRes = await proxy(noOrgReq);
    expect(noOrgRes?.status).toBe(307);
    expect(noOrgRes?.headers.get("location")).toContain(
      "/onboarding/organization"
    );
  });

  it("requireConsoleOrg enforces production config, active org, and admin role (AC-1, AC-6)", async () => {
    vi.stubEnv("NODE_ENV", "production");
    delete process.env.AUTH_JWT_PUBLIC_KEY;
    await expect(requireConsoleOrg()).rejects.toBeInstanceOf(
      AuthConfigurationError
    );

    vi.stubEnv("NODE_ENV", "test");
    await expect(requireConsoleOrg()).rejects.toThrow("NEXT_REDIRECT:/sign-in");

    const noOrgJwt = await makeHs256Token({
      sub: "018f6c38-8921-7000-8000-000000000001",
      session_id: "018f6c38-8921-7000-8000-000000000010",
      org_id: null,
    });
    mockCookies.set(ACCESS_COOKIE, noOrgJwt);
    await expect(requireConsoleOrg()).rejects.toThrow(
      "NEXT_REDIRECT:/onboarding/organization"
    );

    const memberJwt = await makeHs256Token({
      sub: "018f6c38-8921-7000-8000-000000000001",
      session_id: "018f6c38-8921-7000-8000-000000000010",
      org_id: "018f6c38-8921-7000-8000-000000000099",
      org_role: "org:member",
    });
    mockCookies.set(ACCESS_COOKIE, memberJwt);
    const memberSession = await requireConsoleOrg();
    expect(memberSession.isAdmin).toBe(false);
    expect(memberSession.orgRole).toBe("org:member");

    const adminJwt = await makeHs256Token({
      sub: "018f6c38-8921-7000-8000-000000000001",
      session_id: "018f6c38-8921-7000-8000-000000000010",
      org_id: "018f6c38-8921-7000-8000-000000000099",
      org_role: "org:admin",
    });
    mockCookies.set(ACCESS_COOKIE, adminJwt);
    const adminSession = await requireConsoleOrg();
    expect(adminSession.isAdmin).toBe(true);
  });

  it("validateRedirectUrl prevents open redirects (AC-1)", () => {
    expect(validateRedirectUrl("/tasks?tab=open")).toBe("/tasks?tab=open");
    expect(validateRedirectUrl("//evil.com")).toBe("/tasks");
    expect(validateRedirectUrl("https://evil.com")).toBe("/tasks");
    expect(validateRedirectUrl("/\\evil.com")).toBe("/tasks");
  });

  it("Sidebar renders custom OrganizationSwitcher and Profile trigger (AC-5)", () => {
    render(
      <Sidebar
        initialUser={{
          id: "u1",
          email: "alex@example.com",
          username: "alex_dev",
          display_name: "Alex Rivera",
        }}
        initialActiveOrg={{
          id: "o1",
          name: "Acme Core",
          slug: "acme-core",
          role: "org:admin",
        }}
        initialOrgs={[
          { id: "o1", name: "Acme Core", slug: "acme-core", role: "org:admin" },
          {
            id: "o2",
            name: "Beta Labs",
            slug: "beta-labs",
            role: "org:member",
          },
        ]}
      />
    );

    expect(screen.getByText("Acme Core")).toBeInTheDocument();
    expect(screen.getByText("Alex Rivera")).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", { name: /Switch organization/i })
    );
    expect(screen.getByText("Beta Labs")).toBeInTheDocument();
    expect(screen.getByText("Create organization")).toBeInTheDocument();
  });

  it("OrgRecoveryDialog opens on org_inactive event inside ConsoleLayout (AC-5)", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockImplementation(() =>
          Promise.resolve(
            new Response(JSON.stringify({ organizations: [] }), { status: 200 })
          )
        )
    );

    render(
      <ConsoleLayout>
        <div>Console body</div>
      </ConsoleLayout>
    );

    act(() => {
      dispatchOrgForbiddenEvent({
        code: "org_inactive",
        message: "Organization was soft deleted.",
      });
    });

    await waitFor(() => {
      expect(
        screen.getByText("Organization Inactive or Removed")
      ).toBeInTheDocument();
    });
    expect(
      screen.getByText("Organization was soft deleted.")
    ).toBeInTheDocument();
  });

  it("SettingsView gates General/Members/Invitations tabs to org:admin and shows read-only summary + Leave for org:member (AC-6)", () => {
    const { rerender } = render(
      <BreadcrumbProvider>
        <SettingsView isAdmin={false} />
      </BreadcrumbProvider>
    );

    expect(screen.getByText("Leave Organization")).toBeInTheDocument();
    expect(
      screen.queryByRole("tab", { name: "Members" })
    ).not.toBeInTheDocument();

    rerender(
      <BreadcrumbProvider>
        <SettingsView isAdmin={true} />
      </BreadcrumbProvider>
    );

    expect(screen.getByRole("tab", { name: "General" })).toBeInTheDocument();
    expect(
      screen.getByRole("tab", { name: "Organizations" })
    ).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Members" })).toBeInTheDocument();
    expect(
      screen.getByRole("tab", { name: "Invitations" })
    ).toBeInTheDocument();
  });

  it("SettingsView supports '+ Add Organization' and managing multiple organizations in place", async () => {
    const orgsState = [
      {
        id: "org-1",
        name: "Acme Core",
        slug: "acme-core",
        role: "org:admin" as const,
      },
      {
        id: "org-2",
        name: "Beta Labs",
        slug: "beta-labs",
        role: "org:admin" as const,
      },
    ];

    const fetchMock = vi
      .fn()
      .mockImplementation((url: string, init?: RequestInit) => {
        if (url === "/api/auth/organizations" && init?.method === "POST") {
          const created = {
            id: "org-3",
            name: "Platform Ops",
            slug: "platform-ops",
            role: "org:admin" as const,
          };
          orgsState.push(created);
          return Promise.resolve(
            new Response(JSON.stringify({ organization: created }), {
              status: 201,
            })
          );
        }
        if (url === "/api/auth/organizations") {
          return Promise.resolve(
            new Response(JSON.stringify({ organizations: orgsState }), {
              status: 200,
            })
          );
        }
        if (url === "/api/auth/organizations/switch") {
          return Promise.resolve(
            new Response(JSON.stringify({ organization: orgsState[1] }), {
              status: 200,
            })
          );
        }
        if (
          url === "/api/auth/organizations/org-2" &&
          init?.method === "PATCH"
        ) {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                organization: {
                  id: "org-2",
                  name: "Beta Studio",
                  slug: "beta-studio",
                  role: "org:admin",
                },
              }),
              { status: 200 }
            )
          );
        }
        if (
          url === "/api/auth/organizations/org-2" &&
          init?.method === "DELETE"
        ) {
          return Promise.resolve(
            new Response(JSON.stringify({ status: "deleted" }), {
              status: 200,
            })
          );
        }
        return Promise.resolve(
          new Response(JSON.stringify({}), { status: 200 })
        );
      });
    vi.stubGlobal("fetch", fetchMock);

    render(
      <BreadcrumbProvider>
        <SettingsView
          canPersistToApi
          isAdmin={true}
          activeOrgId="org-1"
          getToken={async () => "tok"}
        />
      </BreadcrumbProvider>
    );

    // Header "+ Add Organization" button opens dialog and creates a new org
    const addOrgBtn = screen.getByRole("button", {
      name: /\+ Add Organization/i,
    });
    fireEvent.click(addOrgBtn);

    const dialog = screen.getByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText(/Organization name/i), {
      target: { value: "Platform Ops" },
    });
    fireEvent.change(within(dialog).getByLabelText(/Workspace slug/i), {
      target: { value: "platform-ops" },
    });
    fireEvent.click(
      within(dialog).getByRole("button", { name: /Create Organization/i })
    );

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/auth/organizations",
        expect.objectContaining({ method: "POST" })
      );
    });

    // Switch to Organizations tab to manage all organizations
    const orgsTab = screen.getByRole("tab", { name: "Organizations" });
    fireEvent.mouseDown(orgsTab);

    expect(await screen.findByText("Acme Core")).toBeInTheDocument();
    expect(screen.getByText("Beta Labs")).toBeInTheDocument();
    expect(screen.getByText("Platform Ops")).toBeInTheDocument();

    // Edit Beta Labs
    fireEvent.click(screen.getByRole("button", { name: "Edit Beta Labs" }));
    fireEvent.change(screen.getByDisplayValue("Beta Labs"), {
      target: { value: "Beta Studio" },
    });
    fireEvent.change(screen.getByDisplayValue("beta-labs"), {
      target: { value: "beta-studio" },
    });
    fireEvent.click(screen.getByRole("button", { name: /^Save$/i }));

    expect(await screen.findByText("Beta Studio")).toBeInTheDocument();

    // Switch active org to Beta Studio
    const switchButtons = screen.getAllByRole("button", { name: /Switch/i });
    fireEvent.click(switchButtons[0]!);

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/auth/organizations/switch",
        expect.objectContaining({ method: "POST" })
      );
    });

    // Delete Beta Studio with confirmation
    fireEvent.click(screen.getByRole("button", { name: "Delete Beta Studio" }));
    fireEvent.click(screen.getByRole("button", { name: /Confirm Delete/i }));

    await waitFor(() => {
      expect(screen.queryByText("Beta Studio")).not.toBeInTheDocument();
    });

    vi.unstubAllGlobals();
  });
});
