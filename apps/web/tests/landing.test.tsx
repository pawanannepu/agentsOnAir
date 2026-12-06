import { afterEach, describe, expect, it, vi } from "vitest";
import * as React from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { NextRequest } from "next/server";
import { SignJWT } from "jose";
import proxy from "../src/proxy";
import { ACCESS_COOKIE, REFRESH_COOKIE } from "../src/lib/auth";
import { LandingPage } from "../src/components/landing/landing-page";
import { GITHUB_URL } from "../src/components/landing/links";

class NoopIntersectionObserver {
  observe() {}
  disconnect() {}
  unobserve() {}
  takeRecords() {
    return [];
  }
}

async function signedInToken(): Promise<string> {
  const secret = await globalThis.crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(
      process.env.AUTH_SECRET || "dev-insecure-auth-secret-change-in-production"
    ),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  return new SignJWT({
    session_id: "018f6c38-8921-7000-8000-000000000020",
    org_id: "018f6c38-8921-7000-8000-000000000030",
    org_role: "org:admin",
  })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject("018f6c38-8921-7000-8000-000000000001")
    .setIssuedAt()
    .setExpirationTime("15m")
    .sign(secret);
}

describe("Landing page routing", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("rewrites / to the landing page for signed-out visitors, keeping the URL", async () => {
    vi.stubEnv("NODE_ENV", "test");
    const res = await proxy(new NextRequest("http://localhost:3000/"));
    expect(res?.headers.get("location")).toBeNull();
    expect(res?.headers.get("x-middleware-rewrite")).toContain("/landing");
  });

  it("serves the console at / for signed-in members", async () => {
    vi.stubEnv("NODE_ENV", "test");
    const token = await signedInToken();
    const res = await proxy(
      new NextRequest("http://localhost:3000/", {
        headers: { cookie: `${ACCESS_COOKIE}=${token}` },
      })
    );
    expect(res?.headers.get("x-middleware-rewrite")).toBeNull();
    expect(res?.headers.get("location")).toBeNull();
  });

  it("refreshes an expired session at / instead of showing the landing page", async () => {
    vi.stubEnv("NODE_ENV", "test");
    const res = await proxy(
      new NextRequest("http://localhost:3000/", {
        headers: { cookie: `${REFRESH_COOKIE}=raw_refresh_tok` },
      })
    );
    expect(res?.status).toBe(307);
    expect(res?.headers.get("location")).toContain("/api/auth/refresh");
  });

  it("redirects the internal /landing path back to /", async () => {
    vi.stubEnv("NODE_ENV", "test");
    const res = await proxy(new NextRequest("http://localhost:3000/landing"));
    expect(res?.status).toBe(307);
    expect(new URL(res!.headers.get("location")!).pathname).toBe("/");
  });
});

describe("LandingPage", () => {
  it("links the header to GitHub, sign-in and sign-up", () => {
    vi.stubGlobal("IntersectionObserver", NoopIntersectionObserver);
    render(<LandingPage />);

    const github = screen.getByRole("link", {
      name: /source code on github/i,
    });
    expect(github).toHaveAttribute("href", GITHUB_URL);
    expect(github).toHaveAttribute("target", "_blank");
    expect(github).toHaveAttribute("rel", expect.stringContaining("noopener"));

    expect(screen.getAllByRole("link", { name: "Sign in" })[0]).toHaveAttribute(
      "href",
      "/sign-in"
    );
    expect(
      screen.getAllByRole("link", { name: "Get started" })[0]
    ).toHaveAttribute("href", "/sign-up");
    expect(
      screen.getByRole("heading", { level: 1, name: /reviewed pull requests/i })
    ).toBeInTheDocument();
  });

  it("lets a visitor accept the sample review finding", () => {
    vi.stubGlobal("IntersectionObserver", NoopIntersectionObserver);
    render(<LandingPage />);
    fireEvent.click(screen.getByRole("button", { name: /accept fix/i }));
    expect(screen.getByText(/noted for future reviews/i)).toBeInTheDocument();
  });
});
