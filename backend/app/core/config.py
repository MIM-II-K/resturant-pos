from __future__ import annotations

import os
import secrets
from dataclasses import dataclass, field


def _default_origins() -> list[str]:
    raw = os.environ.get("ALLOWED_ORIGINS", "http://localhost:3000")
    return [origin.strip() for origin in raw.split(",") if origin.strip()]


@dataclass(frozen=True)
class Settings:
    app_name: str = "Bhatti & Hearth Auth Service"
    database_url: str = os.environ.get("DATABASE_URL", "sqlite:///./bhatti_auth.db")
    jwt_secret_key: str = field(
        default_factory=lambda: os.environ.get("JWT_SECRET", "").strip()
        or secrets.token_urlsafe(32)
    )
    jwt_algorithm: str = "HS256"
    jwt_issuer: str = "bhatti-hearth-ops"
    jwt_audience: str = "bhatti-hearth-clients"
    access_token_ttl_seconds: int = int(os.environ.get("ACCESS_TOKEN_TTL_SECONDS", "28800"))
    refresh_token_ttl_seconds: int = int(os.environ.get("REFRESH_TOKEN_TTL_SECONDS", "604800"))
    allowed_origins: list[str] = field(default_factory=_default_origins)


settings = Settings()
