from __future__ import annotations

from datetime import datetime
from typing import Literal
from pydantic import BaseModel, ConfigDict, EmailStr, Field

RoleName = Literal["OWNER", "KITCHEN_STAFF"]


class RoleOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    name: RoleName
    display_name: str
    description: str
    permissions: list[str]
    is_system: bool


class UserOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    email: EmailStr
    display_name: str
    role_id: RoleName
    restaurant_id: str | None = None
    active: bool
    auth_provider: str
    created_at: datetime
    updated_at: datetime


class RestaurantConfigCreate(BaseModel):
    name: str = Field(min_length=2, max_length=100)
    address: str = Field(default="", max_length=200)
    phone: str = Field(default="", max_length=30)
    timezone: str = Field(default="Asia/Kathmandu", min_length=3, max_length=64)
    currency: str = Field(default="NPR", min_length=2, max_length=8)
    vat_rate_bps: int = Field(default=1300, ge=0, le=3000)
    service_charge_bps: int = Field(default=1000, ge=0, le=3000)
    prices_include_vat: bool = False
    round_cash_to_rupee: bool = False
    allow_negative_stock_override: bool = False
    qr_ordering_enabled: bool = True
    table_count: int = Field(default=5, ge=1, le=100)


class RestaurantConfigOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    name: str
    address: str
    phone: str
    owner_id: str
    timezone: str
    currency: str
    vat_rate_bps: int
    service_charge_bps: int
    prices_include_vat: bool
    round_cash_to_rupee: bool
    allow_negative_stock_override: bool
    qr_ordering_enabled: bool
    table_count: int
    order_seq: int
    created_at: datetime
    updated_at: datetime


class RestaurantMemberOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    restaurant_id: str
    user_id: str
    role_id: RoleName
    active: bool
    created_at: datetime


class AuditLogOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    restaurant_id: str | None = None
    actor_user_id: str | None = None
    actor_email: str
    actor_role: str
    action: str
    entity_type: str
    entity_id: str
    details: str
    ip_address: str | None = None
    created_at: datetime


class OwnerBootstrapRequest(BaseModel):
    email: EmailStr
    display_name: str = Field(min_length=2, max_length=100)
    password: str = Field(min_length=8, max_length=128)


class UserRegisterRequest(BaseModel):
    email: EmailStr
    display_name: str = Field(min_length=2, max_length=100)
    role_id: RoleName
    password: str = Field(min_length=8, max_length=128)
    restaurant_id: str | None = Field(default=None, min_length=1, max_length=64)


class LoginRequest(BaseModel):
    email: EmailStr
    password: str = Field(min_length=1, max_length=128)
    restaurant_id: str | None = Field(default=None, min_length=1, max_length=64)


class RefreshTokenRequest(BaseModel):
    refresh_token: str = Field(min_length=20, max_length=4096)
    restaurant_id: str | None = Field(default=None, min_length=1, max_length=64)


class LogoutRequest(BaseModel):
    refresh_token: str | None = Field(default=None, min_length=20, max_length=4096)


class TokenPairResponse(BaseModel):
    access_token: str
    refresh_token: str
    token_type: Literal["Bearer"] = "Bearer"
    expires_in_seconds: int
    refresh_expires_in_seconds: int
    active_restaurant_id: str | None = None
    user: UserOut
    role: RoleOut


class AuthStatusResponse(BaseModel):
    owner_claimed: bool
    role_count: int
    user_count: int
    restaurant_count: int


class AuthenticatedMeResponse(BaseModel):
    user: UserOut
    role: RoleOut
    active_restaurant_id: str | None = None
    memberships: list[RestaurantMemberOut] = []
    claims: dict


TableStatus = Literal["AVAILABLE", "OCCUPIED", "BILL_REQUESTED", "CLOSED"]


class RestaurantTableCreate(BaseModel):
    table_number: int = Field(ge=1, le=500)
    label: str = Field(min_length=1, max_length=64)
    capacity: int = Field(default=4, ge=1, le=40)


class RestaurantTableUpdate(BaseModel):
    label: str | None = Field(default=None, min_length=1, max_length=64)
    capacity: int | None = Field(default=None, ge=1, le=40)
    status: TableStatus | None = None
    active: bool | None = None


class RestaurantTableOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    restaurant_id: str
    table_number: int
    label: str
    capacity: int
    status: TableStatus
    active_session_id: str | None = None
    qr_token: str
    active: bool
    created_at: datetime
    updated_at: datetime


class RestaurantSettingsUpdate(BaseModel):
    timezone: str | None = Field(default=None, min_length=3, max_length=64)
    currency: str | None = Field(default=None, min_length=2, max_length=8)
    vat_rate_bps: int | None = Field(default=None, ge=0, le=3000)
    service_charge_bps: int | None = Field(default=None, ge=0, le=3000)
    prices_include_vat: bool | None = None
    round_cash_to_rupee: bool | None = None
    allow_negative_stock_override: bool | None = None
    qr_ordering_enabled: bool | None = None
    auto_accept_qr_orders: bool | None = None
    kitchen_sound_enabled: bool | None = None
    receipt_footer: str | None = Field(default=None, max_length=255)


class RestaurantSettingsOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    restaurant_id: str
    timezone: str
    currency: str
    vat_rate_bps: int
    service_charge_bps: int
    prices_include_vat: bool
    round_cash_to_rupee: bool
    allow_negative_stock_override: bool
    qr_ordering_enabled: bool
    auto_accept_qr_orders: bool
    kitchen_sound_enabled: bool
    receipt_footer: str
    created_at: datetime
    updated_at: datetime

