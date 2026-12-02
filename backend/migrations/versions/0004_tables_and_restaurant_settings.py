"""add restaurant_settings and restaurant_tables tables

Revision ID: 0004_tables_settings
Revises: 0003_multitenant_audit
Create Date: 2026-11-26 21:30:00

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = "0004_tables_settings"
down_revision: Union[str, Sequence[str], None] = "0003_multitenant_audit"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "restaurant_settings",
        sa.Column("id", sa.String(length=64), nullable=False),
        sa.Column("restaurant_id", sa.String(length=64), nullable=False),
        sa.Column("timezone", sa.String(length=64), nullable=False),
        sa.Column("currency", sa.String(length=8), nullable=False),
        sa.Column("vat_rate_bps", sa.Integer(), nullable=False),
        sa.Column("service_charge_bps", sa.Integer(), nullable=False),
        sa.Column("prices_include_vat", sa.Boolean(), nullable=False),
        sa.Column("round_cash_to_rupee", sa.Boolean(), nullable=False),
        sa.Column("allow_negative_stock_override", sa.Boolean(), nullable=False),
        sa.Column("qr_ordering_enabled", sa.Boolean(), nullable=False),
        sa.Column("auto_accept_qr_orders", sa.Boolean(), nullable=False),
        sa.Column("kitchen_sound_enabled", sa.Boolean(), nullable=False),
        sa.Column("receipt_footer", sa.String(length=255), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["restaurant_id"], ["restaurants.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("restaurant_id"),
    )
    op.create_index(
        "ix_restaurant_settings_restaurant_id", "restaurant_settings", ["restaurant_id"], unique=True
    )

    op.create_table(
        "restaurant_tables",
        sa.Column("id", sa.String(length=64), nullable=False),
        sa.Column("restaurant_id", sa.String(length=64), nullable=False),
        sa.Column("table_number", sa.Integer(), nullable=False),
        sa.Column("label", sa.String(length=64), nullable=False),
        sa.Column("capacity", sa.Integer(), nullable=False),
        sa.Column("status", sa.String(length=32), nullable=False),
        sa.Column("active_session_id", sa.String(length=64), nullable=True),
        sa.Column("qr_token", sa.String(length=64), nullable=False),
        sa.Column("active", sa.Boolean(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["restaurant_id"], ["restaurants.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("qr_token"),
        sa.UniqueConstraint("restaurant_id", "table_number", name="uq_restaurant_tables_tenant_number"),
    )
    op.create_index(
        "ix_restaurant_tables_restaurant_id", "restaurant_tables", ["restaurant_id"], unique=False
    )
    op.create_index("ix_restaurant_tables_status", "restaurant_tables", ["status"], unique=False)


def downgrade() -> None:
    op.drop_index("ix_restaurant_tables_status", table_name="restaurant_tables")
    op.drop_index("ix_restaurant_tables_restaurant_id", table_name="restaurant_tables")
    op.drop_table("restaurant_tables")

    op.drop_index("ix_restaurant_settings_restaurant_id", table_name="restaurant_settings")
    op.drop_table("restaurant_settings")
