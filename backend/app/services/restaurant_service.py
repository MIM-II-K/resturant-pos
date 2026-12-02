from __future__ import annotations

from fastapi import HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..models.auth import User
from ..models.restaurant import Restaurant, RestaurantSettings, RestaurantTable
from ..schemas.auth import (
    RestaurantSettingsOut,
    RestaurantSettingsUpdate,
    RestaurantTableCreate,
    RestaurantTableOut,
    RestaurantTableUpdate,
)
from .auth_service import AuthService


class RestaurantService:
    """Multi-tenant restaurant settings and dining table management."""

    @staticmethod
    def _resolve_active_restaurant(
        db: Session,
        actor: User,
        requested_restaurant_id: str | None,
        fallback_restaurant_id: str | None,
    ) -> str:
        target_rest_id = requested_restaurant_id or fallback_restaurant_id or actor.restaurant_id
        if not target_rest_id:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="No active restaurant selected.",
            )
        AuthService.resolve_tenant_context(db, actor, target_rest_id)
        return target_rest_id

    @classmethod
    def get_settings(
        cls,
        db: Session,
        *,
        actor: User,
        restaurant_id: str | None,
        fallback_restaurant_id: str | None,
    ) -> RestaurantSettingsOut:
        target_rest_id = cls._resolve_active_restaurant(
            db, actor, restaurant_id, fallback_restaurant_id
        )
        settings_row = db.scalar(
            select(RestaurantSettings).where(RestaurantSettings.restaurant_id == target_rest_id)
        )
        if not settings_row:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Restaurant settings not found.",
            )
        return RestaurantSettingsOut.model_validate(settings_row)

    @classmethod
    def update_settings(
        cls,
        db: Session,
        payload: RestaurantSettingsUpdate,
        *,
        actor: User,
        restaurant_id: str | None,
        fallback_restaurant_id: str | None,
        ip_address: str | None = None,
    ) -> RestaurantSettingsOut:
        target_rest_id = cls._resolve_active_restaurant(
            db, actor, restaurant_id, fallback_restaurant_id
        )
        _, effective_role = AuthService.resolve_tenant_context(db, actor, target_rest_id)
        if effective_role.name != "OWNER":
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Only an OWNER of this restaurant can update settings.",
            )

        settings_row = db.scalar(
            select(RestaurantSettings).where(RestaurantSettings.restaurant_id == target_rest_id)
        )
        restaurant = db.get(Restaurant, target_rest_id)
        if not settings_row or not restaurant:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Restaurant settings not found.",
            )

        updates = payload.model_dump(exclude_unset=True)
        if "timezone" in updates and updates["timezone"] is not None:
            updates["timezone"] = updates["timezone"].strip()
            restaurant.timezone = updates["timezone"]
        if "currency" in updates and updates["currency"] is not None:
            updates["currency"] = updates["currency"].strip().upper()
            restaurant.currency = updates["currency"]
        if "receipt_footer" in updates and updates["receipt_footer"] is not None:
            updates["receipt_footer"] = updates["receipt_footer"].strip()

        for field_name in (
            "vat_rate_bps",
            "service_charge_bps",
            "prices_include_vat",
            "round_cash_to_rupee",
            "allow_negative_stock_override",
            "qr_ordering_enabled",
        ):
            if field_name in updates and updates[field_name] is not None:
                setattr(restaurant, field_name, updates[field_name])

        for field_name, value in updates.items():
            setattr(settings_row, field_name, value)

        db.add(restaurant)
        db.add(settings_row)
        AuthService.record_audit_log(
            db,
            restaurant_id=target_rest_id,
            actor_user_id=actor.id,
            actor_email=actor.email,
            actor_role=effective_role.name,
            action="SETTINGS_UPDATED",
            entity_type="restaurant_settings",
            entity_id=settings_row.id,
            details=f"Updated settings fields: {', '.join(sorted(updates.keys())) or 'none'}.",
            ip_address=ip_address,
        )
        db.commit()
        db.refresh(settings_row)
        return RestaurantSettingsOut.model_validate(settings_row)

    @classmethod
    def list_tables(
        cls,
        db: Session,
        *,
        actor: User,
        restaurant_id: str | None,
        fallback_restaurant_id: str | None,
    ) -> list[RestaurantTableOut]:
        target_rest_id = cls._resolve_active_restaurant(
            db, actor, restaurant_id, fallback_restaurant_id
        )
        rows = db.scalars(
            select(RestaurantTable)
            .where(RestaurantTable.restaurant_id == target_rest_id)
            .order_by(RestaurantTable.table_number.asc())
        ).all()
        return [RestaurantTableOut.model_validate(r) for r in rows]

    @classmethod
    def create_table(
        cls,
        db: Session,
        payload: RestaurantTableCreate,
        *,
        actor: User,
        restaurant_id: str | None,
        fallback_restaurant_id: str | None,
        ip_address: str | None = None,
    ) -> RestaurantTableOut:
        target_rest_id = cls._resolve_active_restaurant(
            db, actor, restaurant_id, fallback_restaurant_id
        )
        _, effective_role = AuthService.resolve_tenant_context(db, actor, target_rest_id)
        if effective_role.name != "OWNER":
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Only an OWNER of this restaurant can add tables.",
            )

        existing = db.scalar(
            select(RestaurantTable).where(
                RestaurantTable.restaurant_id == target_rest_id,
                RestaurantTable.table_number == payload.table_number,
            )
        )
        if existing:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=f"Table number {payload.table_number} already exists for this restaurant.",
            )

        table = RestaurantTable(
            restaurant_id=target_rest_id,
            table_number=payload.table_number,
            label=payload.label.strip(),
            capacity=payload.capacity,
            status="AVAILABLE",
            active=True,
        )
        db.add(table)
        db.flush()

        restaurant = db.get(Restaurant, target_rest_id)
        if restaurant:
            restaurant.table_count = (restaurant.table_count or 0) + 1
            db.add(restaurant)

        AuthService.record_audit_log(
            db,
            restaurant_id=target_rest_id,
            actor_user_id=actor.id,
            actor_email=actor.email,
            actor_role=effective_role.name,
            action="TABLE_CREATED",
            entity_type="restaurant_table",
            entity_id=table.id,
            details=f"Added table #{table.table_number} ({table.label}, capacity {table.capacity}).",
            ip_address=ip_address,
        )
        db.commit()
        db.refresh(table)
        return RestaurantTableOut.model_validate(table)

    @classmethod
    def update_table(
        cls,
        db: Session,
        table_id: str,
        payload: RestaurantTableUpdate,
        *,
        actor: User,
        restaurant_id: str | None,
        fallback_restaurant_id: str | None,
        ip_address: str | None = None,
    ) -> RestaurantTableOut:
        target_rest_id = cls._resolve_active_restaurant(
            db, actor, restaurant_id, fallback_restaurant_id
        )
        _, effective_role = AuthService.resolve_tenant_context(db, actor, target_rest_id)
        if effective_role.name != "OWNER":
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Only an OWNER of this restaurant can modify tables.",
            )

        table = db.scalar(
            select(RestaurantTable).where(
                RestaurantTable.id == table_id,
                RestaurantTable.restaurant_id == target_rest_id,
            )
        )
        if not table:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Table not found for this restaurant.",
            )

        updates = payload.model_dump(exclude_unset=True)
        if "label" in updates and updates["label"] is not None:
            updates["label"] = updates["label"].strip()

        for field_name, value in updates.items():
            setattr(table, field_name, value)

        db.add(table)
        AuthService.record_audit_log(
            db,
            restaurant_id=target_rest_id,
            actor_user_id=actor.id,
            actor_email=actor.email,
            actor_role=effective_role.name,
            action="TABLE_UPDATED",
            entity_type="restaurant_table",
            entity_id=table.id,
            details=f"Updated table #{table.table_number}: {', '.join(sorted(updates.keys())) or 'none'}.",
            ip_address=ip_address,
        )
        db.commit()
        db.refresh(table)
        return RestaurantTableOut.model_validate(table)
