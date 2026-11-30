"""GitHub and Google PKCE OAuth provider clients."""

from __future__ import annotations

from dataclasses import dataclass
from urllib.parse import urlencode

import httpx

from app.core.config import settings
from app.domain.exceptions import ExternalServiceError, ValidationError


@dataclass(frozen=True, slots=True)
class OAuthProfile:
    """Normalized identity payload returned by GitHub or Google OAuth."""

    provider: str
    provider_user_id: str
    email: str | None
    email_verified: bool
    username_seed: str
    display_name: str | None = None
    avatar_url: str | None = None


def is_provider_configured(provider: str) -> bool:
    """Return True when OAuth client ID and secret are configured for provider."""
    if provider == "github":
        return bool(
            (settings.GITHUB_OAUTH_CLIENT_ID or "").strip()
            and (settings.GITHUB_OAUTH_CLIENT_SECRET or "").strip()
        )
    if provider == "google":
        return bool(
            (settings.GOOGLE_OAUTH_CLIENT_ID or "").strip()
            and (settings.GOOGLE_OAUTH_CLIENT_SECRET or "").strip()
        )
    return False


class OAuthProviderGateway:
    """Builds PKCE authorization URLs and exchanges OAuth codes for user profiles."""

    def build_authorize_url(
        self,
        *,
        provider: str,
        redirect_uri: str,
        state: str,
        code_challenge: str,
    ) -> str:
        """Build an OAuth 2.0 PKCE authorize URL for GitHub or Google."""
        if provider not in ("github", "google"):
            raise ValidationError(f"Unsupported OAuth provider: {provider}")
        if not is_provider_configured(provider):
            raise ValidationError(f"OAuth provider '{provider}' is not configured")

        if provider == "github":
            params = urlencode(
                {
                    "client_id": settings.GITHUB_OAUTH_CLIENT_ID,
                    "redirect_uri": redirect_uri,
                    "scope": "read:user user:email",
                    "state": state,
                    "code_challenge": code_challenge,
                    "code_challenge_method": "S256",
                }
            )
            return f"https://github.com/login/oauth/authorize?{params}"

        params = urlencode(
            {
                "client_id": settings.GOOGLE_OAUTH_CLIENT_ID,
                "redirect_uri": redirect_uri,
                "response_type": "code",
                "scope": "openid email profile",
                "state": state,
                "code_challenge": code_challenge,
                "code_challenge_method": "S256",
                "access_type": "online",
            }
        )
        return f"https://accounts.google.com/o/oauth2/v2/auth?{params}"

    async def exchange_code(
        self,
        *,
        provider: str,
        code: str,
        code_verifier: str,
        redirect_uri: str,
    ) -> OAuthProfile:
        """Exchange authorization code + PKCE verifier and fetch verified profile."""
        if provider not in ("github", "google"):
            raise ValidationError(f"Unsupported OAuth provider: {provider}")
        if not is_provider_configured(provider):
            raise ValidationError(f"OAuth provider '{provider}' is not configured")

        if provider == "github":
            return await self._exchange_github(
                code=code, code_verifier=code_verifier, redirect_uri=redirect_uri
            )
        return await self._exchange_google(
            code=code, code_verifier=code_verifier, redirect_uri=redirect_uri
        )

    async def _exchange_github(
        self, *, code: str, code_verifier: str, redirect_uri: str
    ) -> OAuthProfile:
        async with httpx.AsyncClient(timeout=15.0) as client:
            token_resp = await client.post(
                "https://github.com/login/oauth/access_token",
                headers={"Accept": "application/json"},
                data={
                    "client_id": settings.GITHUB_OAUTH_CLIENT_ID,
                    "client_secret": settings.GITHUB_OAUTH_CLIENT_SECRET,
                    "code": code,
                    "redirect_uri": redirect_uri,
                    "code_verifier": code_verifier,
                },
            )
            if token_resp.status_code >= 400:
                raise ExternalServiceError("GitHub OAuth token exchange failed")
            token_data = token_resp.json()
            access_token = token_data.get("access_token")
            if not access_token:
                err_desc = (
                    token_data.get("error_description") or "OAuth exchange failed"
                )
                raise ValidationError(str(err_desc))

            auth_headers = {
                "Authorization": f"Bearer {access_token}",
                "Accept": "application/vnd.github+json",
            }
            user_resp = await client.get(
                "https://api.github.com/user", headers=auth_headers
            )
            if user_resp.status_code >= 400:
                raise ExternalServiceError("GitHub user profile fetch failed")
            user_data = user_resp.json()

            emails_resp = await client.get(
                "https://api.github.com/user/emails", headers=auth_headers
            )
            emails_data = emails_resp.json() if emails_resp.status_code < 400 else []

        selected_email: str | None = None
        email_verified = False
        if isinstance(emails_data, list):
            primary_verified = [
                e
                for e in emails_data
                if isinstance(e, dict) and e.get("primary") and e.get("verified")
            ]
            any_verified = [
                e for e in emails_data if isinstance(e, dict) and e.get("verified")
            ]
            chosen = (primary_verified or any_verified or [None])[0]
            if chosen and chosen.get("email"):
                selected_email = str(chosen["email"]).strip().lower()
                email_verified = True

        if not selected_email and user_data.get("email"):
            selected_email = str(user_data["email"]).strip().lower()

        provider_user_id = str(user_data.get("id") or "").strip()
        if not provider_user_id:
            raise ExternalServiceError("GitHub user payload missing id")

        seed = str(user_data.get("login") or "").strip() or (
            selected_email.split("@", 1)[0] if selected_email else "github_user"
        )
        return OAuthProfile(
            provider="github",
            provider_user_id=provider_user_id,
            email=selected_email,
            email_verified=email_verified,
            username_seed=seed,
            display_name=(
                str(user_data["name"]).strip() if user_data.get("name") else None
            ),
            avatar_url=(
                str(user_data["avatar_url"]).strip()
                if user_data.get("avatar_url")
                else None
            ),
        )

    async def _exchange_google(
        self, *, code: str, code_verifier: str, redirect_uri: str
    ) -> OAuthProfile:
        async with httpx.AsyncClient(timeout=15.0) as client:
            token_resp = await client.post(
                "https://oauth2.googleapis.com/token",
                data={
                    "client_id": settings.GOOGLE_OAUTH_CLIENT_ID,
                    "client_secret": settings.GOOGLE_OAUTH_CLIENT_SECRET,
                    "code": code,
                    "code_verifier": code_verifier,
                    "redirect_uri": redirect_uri,
                    "grant_type": "authorization_code",
                },
            )
            if token_resp.status_code >= 400:
                raise ExternalServiceError("Google OAuth token exchange failed")
            token_data = token_resp.json()
            access_token = token_data.get("access_token")
            if not access_token:
                raise ValidationError(
                    "Google OAuth token exchange did not return token"
                )

            info_resp = await client.get(
                "https://openidconnect.googleapis.com/v1/userinfo",
                headers={"Authorization": f"Bearer {access_token}"},
            )
            if info_resp.status_code >= 400:
                raise ExternalServiceError("Google userinfo fetch failed")
            info = info_resp.json()

        provider_user_id = str(info.get("sub") or "").strip()
        if not provider_user_id:
            raise ExternalServiceError("Google userinfo missing sub")

        raw_email = info.get("email")
        email = str(raw_email).strip().lower() if raw_email else None
        email_verified = bool(info.get("email_verified"))
        seed = email.split("@", 1)[0] if email else "google_user"

        return OAuthProfile(
            provider="google",
            provider_user_id=provider_user_id,
            email=email,
            email_verified=email_verified,
            username_seed=seed,
            display_name=str(info["name"]).strip() if info.get("name") else None,
            avatar_url=str(info["picture"]).strip() if info.get("picture") else None,
        )
