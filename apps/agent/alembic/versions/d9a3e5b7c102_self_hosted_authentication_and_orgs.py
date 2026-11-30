"""self_hosted_authentication_and_orgs

Revision ID: d9a3e5b7c102
Revises: c4f9a2e1d803
Create Date: 2026-11-29 17:12:00.000000

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "d9a3e5b7c102"
down_revision: str | Sequence[str] | None = "c4f9a2e1d803"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    """Add self-hosted auth tables and replace Clerk columns with user FKs."""
    # 1. users
    op.create_table(
        "users",
        sa.Column("id", sa.UUID(), nullable=False),
        sa.Column("email", sa.String(length=255), nullable=False),
        sa.Column("email_verified_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("username", sa.String(length=64), nullable=False),
        sa.Column("password_hash", sa.Text(), nullable=True),
        sa.Column("display_name", sa.String(length=255), nullable=True),
        sa.Column("avatar_url", sa.String(length=512), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
        sa.Column("deleted_at", sa.DateTime(timezone=True), nullable=True),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        "uq_users_email_active",
        "users",
        [sa.text("lower(email)")],
        unique=True,
        postgresql_where=sa.text("deleted_at IS NULL"),
    )
    op.create_index(
        "uq_users_username_active",
        "users",
        [sa.text("lower(username)")],
        unique=True,
        postgresql_where=sa.text("deleted_at IS NULL"),
    )

    # 2. oauth_accounts
    op.create_table(
        "oauth_accounts",
        sa.Column("id", sa.UUID(), nullable=False),
        sa.Column("user_id", sa.UUID(), nullable=False),
        sa.Column("provider", sa.String(length=32), nullable=False),
        sa.Column("provider_user_id", sa.String(length=255), nullable=False),
        sa.Column("provider_email", sa.String(length=255), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
        sa.CheckConstraint(
            "provider IN ('github', 'google')",
            name="ck_oauth_accounts_provider",
        ),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint(
            "provider",
            "provider_user_id",
            name="uq_oauth_accounts_provider_user",
        ),
        sa.UniqueConstraint(
            "user_id",
            "provider",
            name="uq_oauth_accounts_user_provider",
        ),
    )
    op.create_index(
        "ix_oauth_accounts_user_id", "oauth_accounts", ["user_id"], unique=False
    )

    # 3. user_sessions
    op.create_table(
        "user_sessions",
        sa.Column("id", sa.UUID(), nullable=False),
        sa.Column("user_id", sa.UUID(), nullable=False),
        sa.Column("active_org_id", sa.UUID(), nullable=True),
        sa.Column("token_hash", sa.String(length=64), nullable=False),
        sa.Column("previous_token_hash", sa.String(length=64), nullable=True),
        sa.Column("rotated_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("last_seen_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("revoked_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("user_agent", sa.String(length=512), nullable=True),
        sa.Column("ip_address", sa.String(length=45), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(
            ["active_org_id"], ["organizations.id"], ondelete="SET NULL"
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("token_hash"),
    )
    op.create_index(
        "ix_user_sessions_user_revoked",
        "user_sessions",
        ["user_id", "revoked_at"],
        unique=False,
    )
    op.create_index(
        "ix_user_sessions_previous_token_hash",
        "user_sessions",
        ["previous_token_hash"],
        unique=False,
    )

    # 4. auth_tokens
    op.create_table(
        "auth_tokens",
        sa.Column("id", sa.UUID(), nullable=False),
        sa.Column("user_id", sa.UUID(), nullable=False),
        sa.Column("purpose", sa.String(length=32), nullable=False),
        sa.Column("token_hash", sa.String(length=64), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("used_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
        sa.CheckConstraint(
            "purpose IN ('email_verify', 'password_reset')",
            name="ck_auth_tokens_purpose",
        ),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("token_hash"),
    )
    op.create_index(
        "ix_auth_tokens_user_purpose",
        "auth_tokens",
        ["user_id", "purpose"],
        unique=False,
    )

    # 5. organization_memberships
    op.create_table(
        "organization_memberships",
        sa.Column("id", sa.UUID(), nullable=False),
        sa.Column("org_id", sa.UUID(), nullable=False),
        sa.Column("user_id", sa.UUID(), nullable=False),
        sa.Column("role", sa.String(length=32), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
        sa.CheckConstraint(
            "role IN ('org:admin', 'org:member')",
            name="ck_organization_memberships_role",
        ),
        sa.ForeignKeyConstraint(["org_id"], ["organizations.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint(
            "org_id",
            "user_id",
            name="uq_organization_memberships_org_user",
        ),
    )
    op.create_index(
        "ix_organization_memberships_user_id",
        "organization_memberships",
        ["user_id"],
        unique=False,
    )

    # 6. organization_invitations
    op.create_table(
        "organization_invitations",
        sa.Column("id", sa.UUID(), nullable=False),
        sa.Column("org_id", sa.UUID(), nullable=False),
        sa.Column("invited_by_user_id", sa.UUID(), nullable=True),
        sa.Column("email", sa.String(length=255), nullable=False),
        sa.Column("role", sa.String(length=32), nullable=False),
        sa.Column("token_hash", sa.String(length=64), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("accepted_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("revoked_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
        sa.CheckConstraint(
            "role IN ('org:admin', 'org:member')",
            name="ck_organization_invitations_role",
        ),
        sa.ForeignKeyConstraint(["org_id"], ["organizations.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(
            ["invited_by_user_id"], ["users.id"], ondelete="SET NULL"
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("token_hash"),
    )
    op.create_index(
        "uq_organization_invitations_pending",
        "organization_invitations",
        ["org_id", sa.text("lower(email)")],
        unique=True,
        postgresql_where=sa.text("accepted_at IS NULL AND revoked_at IS NULL"),
    )

    # 7. Alter organizations: drop clerk_org_id
    op.drop_index("ix_organizations_clerk_org_id", table_name="organizations")
    op.drop_column("organizations", "clerk_org_id")

    # 8. Alter audit_logs: nullable org_id
    op.alter_column(
        "audit_logs",
        "org_id",
        existing_type=sa.UUID(),
        nullable=True,
    )

    # 9. Replace tasks.created_by_clerk_user_id -> created_by_user_id UUID FK
    op.drop_column("tasks", "created_by_clerk_user_id")
    op.add_column("tasks", sa.Column("created_by_user_id", sa.UUID(), nullable=True))
    op.create_foreign_key(
        "fk_tasks_created_by_user_id",
        "tasks",
        "users",
        ["created_by_user_id"],
        ["id"],
        ondelete="SET NULL",
    )

    # 10. Replace task_interventions.clerk_user_id -> user_id UUID FK
    op.drop_index(
        "ix_task_interventions_clerk_user_id", table_name="task_interventions"
    )
    op.drop_column("task_interventions", "clerk_user_id")
    op.add_column(
        "task_interventions", sa.Column("user_id", sa.UUID(), nullable=True)
    )
    op.create_foreign_key(
        "fk_task_interventions_user_id",
        "task_interventions",
        "users",
        ["user_id"],
        ["id"],
        ondelete="SET NULL",
    )
    op.create_index(
        "ix_task_interventions_user_id",
        "task_interventions",
        ["user_id"],
        unique=False,
    )

    # 11. Replace task_approvals.decided_by_clerk_user_id -> decided_by_user_id UUID FK
    op.drop_column("task_approvals", "decided_by_clerk_user_id")
    op.add_column(
        "task_approvals", sa.Column("decided_by_user_id", sa.UUID(), nullable=True)
    )
    op.create_foreign_key(
        "fk_task_approvals_decided_by_user_id",
        "task_approvals",
        "users",
        ["decided_by_user_id"],
        ["id"],
        ondelete="SET NULL",
    )


def downgrade() -> None:
    """Restore Clerk columns and drop self-hosted auth tables."""
    op.drop_constraint(
        "fk_task_approvals_decided_by_user_id", "task_approvals", type_="foreignkey"
    )
    op.drop_column("task_approvals", "decided_by_user_id")
    op.add_column(
        "task_approvals",
        sa.Column("decided_by_clerk_user_id", sa.String(length=255), nullable=True),
    )

    op.drop_index("ix_task_interventions_user_id", table_name="task_interventions")
    op.drop_constraint(
        "fk_task_interventions_user_id", "task_interventions", type_="foreignkey"
    )
    op.drop_column("task_interventions", "user_id")
    op.add_column(
        "task_interventions",
        sa.Column(
            "clerk_user_id",
            sa.String(length=255),
            server_default="",
            nullable=False,
        ),
    )
    op.create_index(
        "ix_task_interventions_clerk_user_id",
        "task_interventions",
        ["clerk_user_id"],
        unique=False,
    )

    op.drop_constraint("fk_tasks_created_by_user_id", "tasks", type_="foreignkey")
    op.drop_column("tasks", "created_by_user_id")
    op.add_column(
        "tasks",
        sa.Column("created_by_clerk_user_id", sa.String(length=255), nullable=True),
    )

    op.alter_column(
        "audit_logs",
        "org_id",
        existing_type=sa.UUID(),
        nullable=False,
    )

    op.add_column(
        "organizations",
        sa.Column(
            "clerk_org_id",
            sa.String(length=255),
            nullable=True,
        ),
    )
    op.execute(
        "UPDATE organizations SET clerk_org_id = 'org_restored_' || id::text "
        "WHERE clerk_org_id IS NULL"
    )
    op.alter_column(
        "organizations",
        "clerk_org_id",
        existing_type=sa.String(length=255),
        nullable=False,
    )
    op.create_index(
        "ix_organizations_clerk_org_id",
        "organizations",
        ["clerk_org_id"],
        unique=True,
    )

    op.drop_index(
        "uq_organization_invitations_pending", table_name="organization_invitations"
    )
    op.drop_table("organization_invitations")

    op.drop_index(
        "ix_organization_memberships_user_id", table_name="organization_memberships"
    )
    op.drop_table("organization_memberships")

    op.drop_index("ix_auth_tokens_user_purpose", table_name="auth_tokens")
    op.drop_table("auth_tokens")

    op.drop_index("ix_user_sessions_previous_token_hash", table_name="user_sessions")
    op.drop_index("ix_user_sessions_user_revoked", table_name="user_sessions")
    op.drop_table("user_sessions")

    op.drop_index("ix_oauth_accounts_user_id", table_name="oauth_accounts")
    op.drop_table("oauth_accounts")

    op.drop_index("uq_users_username_active", table_name="users")
    op.drop_index("uq_users_email_active", table_name="users")
    op.drop_table("users")
