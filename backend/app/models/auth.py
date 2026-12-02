from __future__ import annotations

import uuid
from datetime import datetime, timezone
from typing import TYPE_CHECKING
from sqlalchemy import Boolean, DateTime, ForeignKey, JSON, String, Text
from sqlalchemy.orm import Mapped, mapped_column, relationship

from ..core.db import Base

if TYPE_CHECKING:
    from .restaurant import Restaurant, RestaurantMember


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


def _uuid_str() -> str:
    return str(uuid.uuid4())


SYSTEM_ROLE_SPECS: dict[str, dict] = {
    "OWNER": {
        "display_name": "Restaurant Owner",
        "description": "Full operational, menu, billing, inventory, staff, and financial reporting access.",
        "permissions": [
            "tables:manage",
            "orders:create",
            "orders:prepare",
            "menu:manage",
            "menu:toggle_86",
            "billing:manage",
            "payments:record",
            "inventory:manage",
            "inventory:wastage",
            "reports:view",
            "settings:manage",
            "staff:manage",
            "kitchen:view",
        ],
    },
    "KITCHEN_STAFF": {
        "display_name": "Kitchen Staff (Cook)",
        "description": "Live kitchen order preparation, 86 availability toggle, and authorized wastage.",
        "permissions": [
            "kitchen:view",
            "orders:prepare",
            "menu:toggle_86",
            "inventory:wastage",
        ],
    },
}


class Role(Base):
    __tablename__ = "roles"

    id: Mapped[str] = mapped_column(String(32), primary_key=True)
    name: Mapped[str] = mapped_column(String(32), unique=True, nullable=False, index=True)
    display_name: Mapped[str] = mapped_column(String(60), nullable=False)
    description: Mapped[str] = mapped_column(Text, nullable=False, default="")
    permissions: Mapped[list[str]] = mapped_column(JSON, nullable=False, default=list)
    is_system: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=_utcnow)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=_utcnow, onupdate=_utcnow
    )

    users: Mapped[list["User"]] = relationship("User", back_populates="role")


class User(Base):
    __tablename__ = "users"

    id: Mapped[str] = mapped_column(String(64), primary_key=True, default=lambda: f"usr_{uuid.uuid4().hex[:12]}")
    email: Mapped[str] = mapped_column(String(160), unique=True, nullable=False, index=True)
    display_name: Mapped[str] = mapped_column(String(100), nullable=False)
    password_hash: Mapped[str] = mapped_column(String(255), nullable=False)
    role_id: Mapped[str] = mapped_column(String(32), ForeignKey("roles.id", ondelete="RESTRICT"), nullable=False)
    restaurant_id: Mapped[str | None] = mapped_column(
        String(64), ForeignKey("restaurants.id", ondelete="SET NULL"), nullable=True, index=True
    )
    active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    auth_provider: Mapped[str] = mapped_column(String(32), nullable=False, default="LOCAL_JWT")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=_utcnow)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=_utcnow, onupdate=_utcnow
    )

    role: Mapped[Role] = relationship("Role", back_populates="users", lazy="joined")
    restaurant: Mapped["Restaurant | None"] = relationship(
        "Restaurant", foreign_keys=[restaurant_id], back_populates="staff_members"
    )
    owned_restaurants: Mapped[list["Restaurant"]] = relationship(
        "Restaurant", foreign_keys="Restaurant.owner_id", back_populates="owner"
    )
    memberships: Mapped[list["RestaurantMember"]] = relationship(
        "RestaurantMember", back_populates="user", cascade="all, delete-orphan"
    )
    refresh_tokens: Mapped[list["RefreshToken"]] = relationship(
        "RefreshToken", back_populates="user", cascade="all, delete-orphan"
    )


class RefreshToken(Base):
    __tablename__ = "refresh_tokens"

    id: Mapped[str] = mapped_column(String(64), primary_key=True, default=_uuid_str)
    jti: Mapped[str] = mapped_column(String(64), unique=True, nullable=False, index=True)
    family_id: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    user_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    used: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    revoked: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=_utcnow)

    user: Mapped[User] = relationship("User", back_populates="refresh_tokens")
