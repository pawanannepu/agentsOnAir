import { describe, expect, it } from "vitest";
import { getTableName } from "drizzle-orm";
import {
  auditLogs,
  authTokens,
  credentials,
  oauthAccounts,
  orgMonthlyUsage,
  organizationInvitations,
  organizationMemberships,
  organizations,
  repositories,
  sandboxRuns,
  taskApprovals,
  taskInterventions,
  taskRuns,
  tasks,
  usageEvents,
  userSessions,
  users,
} from "@/db/schema";

describe("Drizzle ORM schema definitions (covers: AC-7)", () => {
  it("defines core and self-hosted authentication relational tables", () => {
    expect(getTableName(organizations)).toBe("organizations");
    expect(getTableName(users)).toBe("users");
    expect(getTableName(oauthAccounts)).toBe("oauth_accounts");
    expect(getTableName(userSessions)).toBe("user_sessions");
    expect(getTableName(authTokens)).toBe("auth_tokens");
    expect(getTableName(organizationMemberships)).toBe(
      "organization_memberships"
    );
    expect(getTableName(organizationInvitations)).toBe(
      "organization_invitations"
    );
    expect(getTableName(repositories)).toBe("repositories");
    expect(getTableName(credentials)).toBe("credentials");
    expect(getTableName(tasks)).toBe("tasks");
    expect(getTableName(taskRuns)).toBe("task_runs");
    expect(getTableName(sandboxRuns)).toBe("sandbox_runs");
    expect(getTableName(auditLogs)).toBe("audit_logs");
  });

  it("exports self-hosted organizations table without Clerk columns", () => {
    expect(organizations.id).toBeDefined();
    expect("clerkOrgId" in organizations).toBe(false);
    expect(organizations.name).toBeDefined();
    expect(organizations.slug).toBeDefined();
    expect(organizations.githubInstallationId).toBeDefined();
    expect(organizations.settings).toBeDefined();
    expect(organizations.createdAt).toBeDefined();
    expect(organizations.updatedAt).toBeDefined();
    expect(organizations.deletedAt).toBeDefined();
  });

  it("exports users, oauthAccounts, userSessions, authTokens, memberships, and invitations", () => {
    expect(users.email).toBeDefined();
    expect(users.emailVerifiedAt).toBeDefined();
    expect(users.username).toBeDefined();
    expect(users.passwordHash).toBeDefined();

    expect(oauthAccounts.provider).toBeDefined();
    expect(oauthAccounts.providerUserId).toBeDefined();

    expect(userSessions.tokenHash).toBeDefined();
    expect(userSessions.previousTokenHash).toBeDefined();
    expect(userSessions.rotatedAt).toBeDefined();
    expect(userSessions.activeOrgId).toBeDefined();

    expect(authTokens.purpose).toBeDefined();
    expect(authTokens.tokenHash).toBeDefined();

    expect(organizationMemberships.orgId).toBeDefined();
    expect(organizationMemberships.userId).toBeDefined();
    expect(organizationMemberships.role).toBeDefined();

    expect(organizationInvitations.email).toBeDefined();
    expect(organizationInvitations.tokenHash).toBeDefined();
  });

  it("exports user UUID foreign keys on tasks, taskInterventions, and taskApprovals", () => {
    expect(tasks.createdByUserId).toBeDefined();
    expect("createdByClerkUserId" in tasks).toBe(false);

    expect(taskInterventions.userId).toBeDefined();
    expect("clerkUserId" in taskInterventions).toBe(false);

    expect(taskApprovals.decidedByUserId).toBeDefined();
    expect("decidedByClerkUserId" in taskApprovals).toBe(false);

    expect(getTableName(usageEvents)).toBe("usage_events");
    expect(getTableName(orgMonthlyUsage)).toBe("org_monthly_usage");
  });
});
