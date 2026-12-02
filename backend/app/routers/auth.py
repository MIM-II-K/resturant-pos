from __future__ import annotations

from fastapi import APIRouter, Body, Depends, Header, HTTPException, Query, Request, status
from sqlalchemy.orm import Session

from ..core.db import get_db
from ..middleware.security import (
    AuthenticatedContext,
    auth_rate_limiter,
    get_current_user,
    require_permissions,
    require_roles,
)
from ..models.restaurant import Restaurant
from ..schemas.auth import (
    AuditLogOut,
    AuthenticatedMeResponse,
    AuthStatusResponse,
    LoginRequest,
    LogoutRequest,
    OwnerBootstrapRequest,
    RefreshTokenRequest,
    RestaurantConfigCreate,
    RestaurantConfigOut,
    RestaurantMemberOut,
    RoleOut,
    TokenPairResponse,
    UserOut,
    UserRegisterRequest,
)
from ..services.auth_service import AuthService

router = APIRouter(prefix="/api/auth", tags=["authentication"])


def _client_ip(request: Request) -> str | None:
    return request.client.host if request.client else None


@router.get("/roles", response_model=list[RoleOut])
def list_roles(db: Session = Depends(get_db)) -> list[RoleOut]:
    return AuthService.list_roles(db)


@router.get("/status", response_model=AuthStatusResponse)
def auth_status(db: Session = Depends(get_db)) -> AuthStatusResponse:
    return AuthService.get_status(db)


@router.post(
    "/bootstrap-owner",
    response_model=TokenPairResponse,
    status_code=status.HTTP_201_CREATED,
    dependencies=[Depends(auth_rate_limiter)],
)
def bootstrap_owner(
    payload: OwnerBootstrapRequest,
    request: Request,
    db: Session = Depends(get_db),
) -> TokenPairResponse:
    return AuthService.bootstrap_owner(db, payload, ip_address=_client_ip(request))


@router.post(
    "/login",
    response_model=TokenPairResponse,
    dependencies=[Depends(auth_rate_limiter)],
)
def login(
    payload: LoginRequest,
    request: Request,
    db: Session = Depends(get_db),
) -> TokenPairResponse:
    return AuthService.login(db, payload, ip_address=_client_ip(request))


@router.post(
    "/refresh-token",
    response_model=TokenPairResponse,
    dependencies=[Depends(auth_rate_limiter)],
)
def refresh_token(
    payload: RefreshTokenRequest,
    request: Request,
    db: Session = Depends(get_db),
) -> TokenPairResponse:
    return AuthService.refresh_token(db, payload, ip_address=_client_ip(request))


@router.post("/logout")
def logout(
    request: Request,
    payload: LogoutRequest | None = Body(default=None),
    authorization: str | None = Header(default=None),
    db: Session = Depends(get_db),
) -> dict[str, bool]:
    return AuthService.logout(
        db,
        payload=payload,
        authorization=authorization,
        ip_address=_client_ip(request),
    )


@router.post(
    "/register",
    status_code=status.HTTP_201_CREATED,
)
def register_staff(
    payload: UserRegisterRequest,
    request: Request,
    ctx: AuthenticatedContext = Depends(require_roles("OWNER")),
    _perm: AuthenticatedContext = Depends(require_permissions("staff:manage")),
    db: Session = Depends(get_db),
) -> dict:
    return AuthService.register_staff(
        db,
        payload,
        actor=ctx.user,
        actor_restaurant_id=ctx.active_restaurant_id,
        ip_address=_client_ip(request),
    )


@router.post(
    "/restaurant",
    response_model=RestaurantConfigOut,
    status_code=status.HTTP_201_CREATED,
)
def create_restaurant_config(
    payload: RestaurantConfigCreate,
    request: Request,
    ctx: AuthenticatedContext = Depends(require_roles("OWNER")),
    _perm: AuthenticatedContext = Depends(require_permissions("settings:manage")),
    db: Session = Depends(get_db),
) -> RestaurantConfigOut:
    return AuthService.create_restaurant(
        db,
        payload,
        owner=ctx.user,
        ip_address=_client_ip(request),
    )


@router.get("/restaurant", response_model=RestaurantConfigOut)
def get_restaurant_config(
    restaurant_id: str | None = Query(default=None, min_length=1, max_length=64),
    ctx: AuthenticatedContext = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> RestaurantConfigOut:
    target_rest_id = restaurant_id or ctx.active_restaurant_id or ctx.user.restaurant_id
    if not target_rest_id:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Restaurant configuration not initialized.",
        )

    if restaurant_id:
        AuthService.resolve_tenant_context(db, ctx.user, restaurant_id)

    restaurant = db.get(Restaurant, target_rest_id)
    if not restaurant:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Restaurant configuration not found.",
        )
    return RestaurantConfigOut.model_validate(restaurant)


@router.get("/memberships", response_model=list[RestaurantMemberOut])
def list_memberships(
    ctx: AuthenticatedContext = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> list[RestaurantMemberOut]:
    return AuthService.list_memberships(db, ctx.user.id)


@router.get("/audit-logs", response_model=list[AuditLogOut])
def list_audit_logs(
    restaurant_id: str | None = Query(default=None, min_length=1, max_length=64),
    limit: int = Query(default=100, ge=1, le=500),
    ctx: AuthenticatedContext = Depends(require_roles("OWNER")),
    _perm: AuthenticatedContext = Depends(require_permissions("reports:view")),
    db: Session = Depends(get_db),
) -> list[AuditLogOut]:
    target_rest_id = restaurant_id or ctx.active_restaurant_id or ctx.user.restaurant_id
    if not target_rest_id:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="No active restaurant tenant selected for audit logs.",
        )

    _, target_role = AuthService.resolve_tenant_context(db, ctx.user, target_rest_id)
    if target_role.name != "OWNER":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only an OWNER of this restaurant can inspect audit logs.",
        )

    return AuthService.list_audit_logs(db, target_rest_id, limit=limit)


@router.get("/me", response_model=AuthenticatedMeResponse)
def get_me(
    ctx: AuthenticatedContext = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> AuthenticatedMeResponse:
    return AuthenticatedMeResponse(
        user=UserOut.model_validate(ctx.user),
        role=RoleOut.model_validate(ctx.effective_role),
        active_restaurant_id=ctx.active_restaurant_id,
        memberships=AuthService.list_memberships(db, ctx.user.id),
        claims=ctx.claims,
    )
