from __future__ import annotations

import uuid
from datetime import datetime, timezone
from typing import TYPE_CHECKING
from sqlalchemy import Boolean, DateTime, ForeignKey, Integer, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column, relationship

from ..core.db import Base

if TYPE_CHECKING:
    from .auth import Role, User


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


class Restaurant(Base):
    """Base restaurant operational configuration model (multi-tenant root)."""

    __tablename__ = "restaurants"

    id: Mapped[str] = mapped_column(
        String(64), primary_key=True, default=lambda: f"rest_{uuid.uuid4().hex[:12]}"
    )
    name: Mapped[str] = mapped_column(String(100), nullable=False)
    address: Mapped[str] = mapped_column(String(200), nullable=False, default="")
    phone: Mapped[str] = mapped_column(String(30), nullable=False, default="")
    owner_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("users.id", ondelete="RESTRICT"), nullable=False, index=True
    )
    timezone: Mapped[str] = mapped_column(String(64), nullable=False, default="Asia/Kathmandu")
    currency: Mapped[str] = mapped_column(String(8), nullable=False, default="NPR")
    vat_rate_bps: Mapped[int] = mapped_column(Integer, nullable=False, default=1300)
    service_charge_bps: Mapped[int] = mapped_column(Integer, nullable=False, default=1000)
    prices_include_vat: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    round_cash_to_rupee: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    allow_negative_stock_override: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    qr_ordering_enabled: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    table_count: Mapped[int] = mapped_column(Integer, nullable=False, default=5)
    order_seq: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=_utcnow)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=_utcnow, onupdate=_utcnow
    )

    owner: Mapped["User"] = relationship(
        "User", foreign_keys=[owner_id], back_populates="owned_restaurants"
    )
    staff_members: Mapped[list["User"]] = relationship(
        "User", foreign_keys="User.restaurant_id", back_populates="restaurant"
    )
    memberships: Mapped[list["RestaurantMember"]] = relationship(
        "RestaurantMember", back_populates="restaurant", cascade="all, delete-orphan"
    )
    settings: Mapped["RestaurantSettings | None"] = relationship(
        "RestaurantSettings", back_populates="restaurant", uselist=False, cascade="all, delete-orphan"
    )
    tables: Mapped[list["RestaurantTable"]] = relationship(
        "RestaurantTable", back_populates="restaurant", cascade="all, delete-orphan"
    )
    audit_logs: Mapped[list["AuditLog"]] = relationship(
        "AuditLog", back_populates="restaurant", cascade="all, delete-orphan"
    )


class RestaurantSettings(Base):
    """Per-tenant billing, tax, kitchen, and QR ordering settings."""

    __tablename__ = "restaurant_settings"

    id: Mapped[str] = mapped_column(
        String(64), primary_key=True, default=lambda: f"rset_{uuid.uuid4().hex[:12]}"
    )
    restaurant_id: Mapped[str] = mapped_column(
        String(64),
        ForeignKey("restaurants.id", ondelete="CASCADE"),
        nullable=False,
        unique=True,
        index=True,
    )
    timezone: Mapped[str] = mapped_column(String(64), nullable=False, default="Asia/Kathmandu")
    currency: Mapped[str] = mapped_column(String(8), nullable=False, default="NPR")
    vat_rate_bps: Mapped[int] = mapped_column(Integer, nullable=False, default=1300)
    service_charge_bps: Mapped[int] = mapped_column(Integer, nullable=False, default=1000)
    prices_include_vat: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    round_cash_to_rupee: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    allow_negative_stock_override: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    qr_ordering_enabled: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    auto_accept_qr_orders: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    kitchen_sound_enabled: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    receipt_footer: Mapped[str] = mapped_column(
        String(255), nullable=False, default="Thank you for dining with us!"
    )
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=_utcnow)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=_utcnow, onupdate=_utcnow
    )

    restaurant: Mapped["Restaurant"] = relationship("Restaurant", back_populates="settings")


class RestaurantTable(Base):
    """Multi-tenant dining table model with QR token and operational status."""

    __tablename__ = "restaurant_tables"
    __table_args__ = (
        UniqueConstraint("restaurant_id", "table_number", name="uq_restaurant_tables_tenant_number"),
    )

    id: Mapped[str] = mapped_column(
        String(64), primary_key=True, default=lambda: f"tbl_{uuid.uuid4().hex[:12]}"
    )
    restaurant_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("restaurants.id", ondelete="CASCADE"), nullable=False, index=True
    )
    table_number: Mapped[int] = mapped_column(Integer, nullable=False)
    label: Mapped[str] = mapped_column(String(64), nullable=False)
    capacity: Mapped[int] = mapped_column(Integer, nullable=False, default=4)
    status: Mapped[str] = mapped_column(String(32), nullable=False, default="AVAILABLE", index=True)
    active_session_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    qr_token: Mapped[str] = mapped_column(
        String(64), nullable=False, unique=True, default=lambda: f"qr_{uuid.uuid4().hex[:16]}"
    )
    active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=_utcnow)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=_utcnow, onupdate=_utcnow
    )

    restaurant: Mapped["Restaurant"] = relationship("Restaurant", back_populates="tables")


# Alias for domain imports expecting `Table`
Table = RestaurantTable


class RestaurantMember(Base):
    """Multi-tenant membership linking a User to a Restaurant with a tenant-scoped Role."""

    __tablename__ = "restaurant_members"
    __table_args__ = (
        UniqueConstraint("restaurant_id", "user_id", name="uq_restaurant_members_tenant_user"),
    )

    id: Mapped[str] = mapped_column(
        String(64), primary_key=True, default=lambda: f"mem_{uuid.uuid4().hex[:12]}"
    )
    restaurant_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("restaurants.id", ondelete="CASCADE"), nullable=False, index=True
    )
    user_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    role_id: Mapped[str] = mapped_column(
        String(32), ForeignKey("roles.id", ondelete="RESTRICT"), nullable=False
    )
    active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=_utcnow)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=_utcnow, onupdate=_utcnow
    )

    restaurant: Mapped["Restaurant"] = relationship("Restaurant", back_populates="memberships")
    user: Mapped["User"] = relationship("User", back_populates="memberships")
    role: Mapped["Role"] = relationship("Role", lazy="joined")


class AuditLog(Base):
    """Append-only operational and security audit log scoped by tenant."""

    __tablename__ = "audit_logs"

    id: Mapped[str] = mapped_column(
        String(64), primary_key=True, default=lambda: f"aud_{uuid.uuid4().hex[:12]}"
    )
    restaurant_id: Mapped[str | None] = mapped_column(
        String(64), ForeignKey("restaurants.id", ondelete="CASCADE"), nullable=True, index=True
    )
    actor_user_id: Mapped[str | None] = mapped_column(
        String(64), ForeignKey("users.id", ondelete="SET NULL"), nullable=True, index=True
    )
    actor_email: Mapped[str] = mapped_column(String(160), nullable=False)
    actor_role: Mapped[str] = mapped_column(String(32), nullable=False)
    action: Mapped[str] = mapped_column(String(80), nullable=False, index=True)
    entity_type: Mapped[str] = mapped_column(String(60), nullable=False)
    entity_id: Mapped[str] = mapped_column(String(128), nullable=False)
    details: Mapped[str] = mapped_column(Text, nullable=False, default="")
    ip_address: Mapped[str | None] = mapped_column(String(64), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=_utcnow, index=True
    )

    restaurant: Mapped["Restaurant | None"] = relationship("Restaurant", back_populates="audit_logs")
