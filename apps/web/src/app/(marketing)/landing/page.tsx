import type { Metadata } from "next";
import { LandingPage } from "@/components/landing/landing-page";

export const metadata: Metadata = {
  title: {
    absolute: "agentsOnAir · Coding agents that open reviewed pull requests",
  },
  description:
    "Open-source coding agents for GitHub teams. Forge writes and tests the change in an isolated E2B microVM, an independent Reviewer checks it, then a pull request opens.",
  openGraph: {
    title: "agentsOnAir · Coding agents that open reviewed pull requests",
    description:
      "Open-source coding agents for GitHub teams, with live runs, full-context code review and guardrails.",
    type: "website",
  },
};

/**
 * Public landing page. Served at "/" to signed-out visitors through a
 * rewrite in `src/proxy.ts`; the "/landing" URL itself redirects to "/".
 */
export default function Landing() {
  return <LandingPage />;
}
