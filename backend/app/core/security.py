from __future__ import annotations

import uuid
from datetime import datetime, timedelta, timezone
import jwt
from passlib.context import CryptContext

from .config import settings

pwd_context = CryptContext(schemes=["bcrypt"], deprecated="auto")

# Precomputed bcrypt hash used when checking non-existent users to reduce timing side channels.
_DUMMY_BCRYPT_HASH = pwd_context.hash("bhatti-dummy-timing-check-value")


def hash_password(plain_password: str) -> str:
    if not isinstance(plain_password, str) or len(plain_password) < 8 or len(plain_password) > 128:
        raise ValueError("Password must be between 8 and 128 characters.")
    if not plain_password.strip():
        raise ValueError("Password cannot be blank whitespace.")
    return pwd_context.hash(plain_password)


def verify_password(plain_password: str, stored_hash: str) -> bool:
    if not plain_password or not stored_hash:
        return False
    try:
        return pwd_context.verify(plain_password, stored_hash)
    except Exception:
        return False


def verify_dummy_password(plain_password: str) -> None:
    try:
        pwd_context.verify(plain_password or "dummy", _DUMMY_BCRYPT_HASH)
    except Exception:
        pass


def create_access_token(
    *,
    user_id: str,
    email: str,
    role: str,
    permissions: list[str],
    restaurant_id: str | None = None,
    ttl_seconds: int | None = None,
) -> tuple[str, str, int]:
    now = datetime.now(timezone.utc)
    ttl = max(60, min(86400, int(ttl_seconds or settings.access_token_ttl_seconds)))
    jti = str(uuid.uuid4())
    payload = {
        "sub": user_id,
        "email": email,
        "role": role,
        "permissions": permissions,
        "restaurant_id": restaurant_id,
        "token_use": "access",
        "jti": jti,
        "iss": settings.jwt_issuer,
        "aud": settings.jwt_audience,
        "iat": int(now.timestamp()),
        "exp": int((now + timedelta(seconds=ttl)).timestamp()),
    }
    encoded = jwt.encode(payload, settings.jwt_secret_key, algorithm=settings.jwt_algorithm)
    return encoded, jti, ttl


def create_refresh_token(
    *,
    user_id: str,
    email: str,
    role: str,
    restaurant_id: str | None = None,
    family_id: str | None = None,
    ttl_seconds: int | None = None,
) -> tuple[str, str, str, datetime, int]:
    now = datetime.now(timezone.utc)
    ttl = max(300, min(30 * 86400, int(ttl_seconds or settings.refresh_token_ttl_seconds)))
    jti = str(uuid.uuid4())
    fam = family_id or f"fam_{uuid.uuid4()}"
    expires_at = now + timedelta(seconds=ttl)
    payload = {
        "sub": user_id,
        "email": email,
        "role": role,
        "restaurant_id": restaurant_id,
        "token_use": "refresh",
        "family_id": fam,
        "jti": jti,
        "iss": settings.jwt_issuer,
        "aud": settings.jwt_audience,
        "iat": int(now.timestamp()),
        "exp": int(expires_at.timestamp()),
    }
    encoded = jwt.encode(payload, settings.jwt_secret_key, algorithm=settings.jwt_algorithm)
    return encoded, jti, fam, expires_at, ttl


def decode_access_token(token: str) -> dict:
    payload = jwt.decode(
        token,
        settings.jwt_secret_key,
        algorithms=[settings.jwt_algorithm],
        issuer=settings.jwt_issuer,
        audience=settings.jwt_audience,
    )
    if payload.get("token_use") != "access":
        raise jwt.InvalidTokenError("Token is not an access token.")
    return payload


def decode_refresh_token(token: str) -> dict:
    payload = jwt.decode(
        token,
        settings.jwt_secret_key,
        algorithms=[settings.jwt_algorithm],
        issuer=settings.jwt_issuer,
        audience=settings.jwt_audience,
    )
    if payload.get("token_use") != "refresh" or not payload.get("family_id") or not payload.get("jti"):
        raise jwt.InvalidTokenError("Token is not a valid refresh token.")
    return payload
