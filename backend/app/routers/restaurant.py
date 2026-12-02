from __future__ import annotations

from fastapi import APIRouter, Depends, Query, Request, status
from sqlalchemy.orm import Session

from ..core.db import get_db
from ..middleware.security import (
    AuthenticatedContext,
    get_current_user,
    require_permissions,
    require_roles,
)
from ..schemas.auth import (
    RestaurantSettingsOut,
    RestaurantSettingsUpdate,
    RestaurantTableCreate,
    RestaurantTableOut,
    RestaurantTableUpdate,
)
from ..services.restaurant_service import RestaurantService

router = APIRouter(prefix="/api/restaurant", tags=["restaurant"])


def _client_ip(request: Request) -> str | None:
    return request.client.host if request.client else None


@router.get("/settings", response_model=RestaurantSettingsOut)
def get_restaurant_settings(
    restaurant_id: str | None = Query(default=None, min_length=1, max_length=64),
    ctx: AuthenticatedContext = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> RestaurantSettingsOut:
    return RestaurantService.get_settings(
        db,
        actor=ctx.user,
        restaurant_id=restaurant_id,
        fallback_restaurant_id=ctx.active_restaurant_id,
    )


@router.patch("/settings", response_model=RestaurantSettingsOut)
def update_restaurant_settings(
    payload: RestaurantSettingsUpdate,
    request: Request,
    restaurant_id: str | None = Query(default=None, min_length=1, max_length=64),
    ctx: AuthenticatedContext = Depends(require_roles("OWNER")),
    _perm: AuthenticatedContext = Depends(require_permissions("settings:manage")),
    db: Session = Depends(get_db),
) -> RestaurantSettingsOut:
    return RestaurantService.update_settings(
        db,
        payload,
        actor=ctx.user,
        restaurant_id=restaurant_id,
        fallback_restaurant_id=ctx.active_restaurant_id,
        ip_address=_client_ip(request),
    )


@router.get("/tables", response_model=list[RestaurantTableOut])
def list_restaurant_tables(
    restaurant_id: str | None = Query(default=None, min_length=1, max_length=64),
    ctx: AuthenticatedContext = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> list[RestaurantTableOut]:
    return RestaurantService.list_tables(
        db,
        actor=ctx.user,
        restaurant_id=restaurant_id,
        fallback_restaurant_id=ctx.active_restaurant_id,
    )


@router.post(
    "/tables",
    response_model=RestaurantTableOut,
    status_code=status.HTTP_201_CREATED,
)
def create_restaurant_table(
    payload: RestaurantTableCreate,
    request: Request,
    restaurant_id: str | None = Query(default=None, min_length=1, max_length=64),
    ctx: AuthenticatedContext = Depends(require_roles("OWNER")),
    _perm: AuthenticatedContext = Depends(require_permissions("settings:manage")),
    db: Session = Depends(get_db),
) -> RestaurantTableOut:
    return RestaurantService.create_table(
        db,
        payload,
        actor=ctx.user,
        restaurant_id=restaurant_id,
        fallback_restaurant_id=ctx.active_restaurant_id,
        ip_address=_client_ip(request),
    )


@router.patch("/tables/{table_id}", response_model=RestaurantTableOut)
def update_restaurant_table(
    table_id: str,
    payload: RestaurantTableUpdate,
    request: Request,
    restaurant_id: str | None = Query(default=None, min_length=1, max_length=64),
    ctx: AuthenticatedContext = Depends(require_roles("OWNER")),
    _perm: AuthenticatedContext = Depends(require_permissions("tables:manage")),
    db: Session = Depends(get_db),
) -> RestaurantTableOut:
    return RestaurantService.update_table(
        db,
        table_id,
        payload,
        actor=ctx.user,
        restaurant_id=restaurant_id,
        fallback_restaurant_id=ctx.active_restaurant_id,
        ip_address=_client_ip(request),
    )
