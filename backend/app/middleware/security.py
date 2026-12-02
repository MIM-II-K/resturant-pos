from __future__ import annotations

import time
from collections import defaultdict
from collections.abc import Callable
from fastapi import Depends, HTTPException, Request, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy import select
from sqlalchemy.orm import Session
from starlette.middleware.base import BaseHTTPMiddleware
from starlette.responses import Response

from ..core.db import get_db
from ..core.security import decode_access_token
from ..models.auth import Role, User
from ..models.restaurant import RestaurantMember

bearer_scheme = HTTPBearer(auto_error=False)


class SecurityHeadersMiddleware(BaseHTTPMiddleware):
    """Applies defensive HTTP headers and prevents caching on auth endpoints."""

    async def dispatch(self, request: Request, call_next: Callable) -> Response:
        response = await call_next(request)
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
        if request.url.path.startswith("/api/auth"):
            response.headers["Cache-Control"] = "no-store, no-cache, must-revalidate, private"
            response.headers["Pragma"] = "no-cache"
        return response


class AuthRateLimiter:
    """Sliding-window in-memory rate limiter for authentication endpoints."""

    def __init__(self, window_seconds: int = 60, max_requests: int = 30) -> None:
        self.window_seconds = window_seconds
        self.max_requests = max_requests
        self._hits: dict[str, list[float]] = defaultdict(list)

    def __call__(self, request: Request) -> None:
        client_ip = request.client.host if request.client else "unknown"
        now = time.monotonic()
        cutoff = now - self.window_seconds
        recent = [ts for ts in self._hits[client_ip] if ts > cutoff]
        if len(recent) >= self.max_requests:
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail="Too many authentication attempts. Please wait a moment.",
            )
        recent.append(now)
        self._hits[client_ip] = recent


auth_rate_limiter = AuthRateLimiter(window_seconds=60, max_requests=30)


class AuthenticatedContext:
    def __init__(
        self,
        user: User,
        claims: dict,
        active_restaurant_id: str | None = None,
        effective_role: Role | None = None,
    ) -> None:
        self.user = user
        self.claims = claims
        self.active_restaurant_id = active_restaurant_id
        self.effective_role = effective_role or user.role


def get_current_user(
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer_scheme),
    db: Session = Depends(get_db),
) -> AuthenticatedContext:
    if not credentials or credentials.scheme.lower() != "bearer":
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Missing Authorization Bearer token.",
        )

    try:
        claims = decode_access_token(credentials.credentials)
    except Exception:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or expired access token.",
        )

    user = db.get(User, claims.get("sub"))
    if not user or not user.active:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="User session is inactive or does not exist.",
        )

    active_restaurant_id: str | None = claims.get("restaurant_id")
    effective_role: Role = user.role

    if active_restaurant_id:
        membership = db.scalar(
            select(RestaurantMember).where(
                RestaurantMember.restaurant_id == active_restaurant_id,
                RestaurantMember.user_id == user.id,
                RestaurantMember.active.is_(True),
            )
        )
        if not membership:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="User membership for this restaurant is missing or inactive.",
            )
        effective_role = membership.role
    elif user.restaurant_id:
        membership = db.scalar(
            select(RestaurantMember).where(
                RestaurantMember.restaurant_id == user.restaurant_id,
                RestaurantMember.user_id == user.id,
                RestaurantMember.active.is_(True),
            )
        )
        if membership:
            active_restaurant_id = membership.restaurant_id
            effective_role = membership.role

    return AuthenticatedContext(
        user=user,
        claims=claims,
        active_restaurant_id=active_restaurant_id,
        effective_role=effective_role,
    )


def require_roles(*allowed_roles: str) -> Callable:
    def _dependency(ctx: AuthenticatedContext = Depends(get_current_user)) -> AuthenticatedContext:
        if ctx.effective_role.id not in allowed_roles:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Insufficient role privileges.",
            )
        return ctx

    return _dependency


def require_permissions(*required_permissions: str) -> Callable:
    def _dependency(ctx: AuthenticatedContext = Depends(get_current_user)) -> AuthenticatedContext:
        user_perms = set(ctx.effective_role.permissions or [])
        if not set(required_permissions).issubset(user_perms):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Missing required permission.",
            )
        return ctx

    return _dependency
