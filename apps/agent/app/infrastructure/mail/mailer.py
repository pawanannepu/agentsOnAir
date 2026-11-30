"""SMTP and development console fallback mailer."""

from __future__ import annotations

import logging
from email.message import EmailMessage

import aiosmtplib

from app.core.config import settings

logger = logging.getLogger(__name__)


class MailerGateway:
    """Delivers transactional auth emails via SMTP or structured log fallback."""

    async def send_email(
        self,
        *,
        to_email: str,
        subject: str,
        text_body: str,
        html_body: str | None = None,
    ) -> bool:
        """Send an email if SMTP_HOST is configured; otherwise log structured output."""
        smtp_host = (settings.SMTP_HOST or "").strip()
        if not smtp_host:
            logger.info(
                "mailer.dev_fallback to=%s subject=%r body=%s",
                to_email,
                subject,
                text_body,
            )
            return False

        msg = EmailMessage()
        msg["From"] = settings.SMTP_FROM
        msg["To"] = to_email
        msg["Subject"] = subject
        msg.set_content(text_body)
        if html_body:
            msg.add_alternative(html_body, subtype="html")

        await aiosmtplib.send(
            msg,
            hostname=smtp_host,
            port=settings.SMTP_PORT,
            username=(settings.SMTP_USER or None),
            password=(settings.SMTP_PASSWORD or None),
            start_tls=settings.SMTP_TLS,
        )
        return True

    async def send_verification_email(self, *, to_email: str, verify_url: str) -> bool:
        """Send email verification link."""
        return await self.send_email(
            to_email=to_email,
            subject="Verify your agentsOnAir email address",
            text_body=(
                "Verify your email address by opening this link within 24 hours:\n\n"
                f"{verify_url}\n"
            ),
        )

    async def send_password_reset_email(self, *, to_email: str, reset_url: str) -> bool:
        """Send password reset link."""
        return await self.send_email(
            to_email=to_email,
            subject="Reset your agentsOnAir password",
            text_body=(
                "Reset your password by opening this link within 1 hour:\n\n"
                f"{reset_url}\n"
            ),
        )

    async def send_org_invitation_email(
        self, *, to_email: str, org_name: str, role: str, invite_url: str
    ) -> bool:
        """Send organization invitation link."""
        return await self.send_email(
            to_email=to_email,
            subject=f"You are invited to join {org_name} on agentsOnAir",
            text_body=(
                f"You have been invited to join {org_name} as {role}.\n\n"
                f"Accept your invitation within 7 days:\n{invite_url}\n"
            ),
        )
