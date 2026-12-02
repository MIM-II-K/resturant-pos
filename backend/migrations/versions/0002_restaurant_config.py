"""add restaurants base config table and users.restaurant_id

Revision ID: 0002_restaurant_config
Revises: 0001_initial_auth
Create Date: 2026-11-26 21:25:00

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = "0002_restaurant_config"
down_revision: Union[str, Sequence[str], None] = "0001_initial_auth"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "restaurants",
        sa.Column("id", sa.String(length=64), nullable=False),
        sa.Column("name", sa.String(length=100), nullable=False),
        sa.Column("address", sa.String(length=200), nullable=False),
        sa.Column("phone", sa.String(length=30), nullable=False),
        sa.Column("owner_id", sa.String(length=64), nullable=False),
        sa.Column("timezone", sa.String(length=64), nullable=False),
        sa.Column("currency", sa.String(length=8), nullable=False),
        sa.Column("vat_rate_bps", sa.Integer(), nullable=False),
        sa.Column("service_charge_bps", sa.Integer(), nullable=False),
        sa.Column("prices_include_vat", sa.Boolean(), nullable=False),
        sa.Column("round_cash_to_rupee", sa.Boolean(), nullable=False),
        sa.Column("allow_negative_stock_override", sa.Boolean(), nullable=False),
        sa.Column("qr_ordering_enabled", sa.Boolean(), nullable=False),
        sa.Column("table_count", sa.Integer(), nullable=False),
        sa.Column("order_seq", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["owner_id"], ["users.id"], ondelete="RESTRICT"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_restaurants_owner_id", "restaurants", ["owner_id"], unique=False)

    with op.batch_alter_table("users") as batch_op:
        batch_op.add_column(sa.Column("restaurant_id", sa.String(length=64), nullable=True))
        batch_op.create_index("ix_users_restaurant_id", ["restaurant_id"], unique=False)
        batch_op.create_foreign_key(
            "fk_users_restaurant_id", "restaurants", ["restaurant_id"], ["id"], ondelete="SET NULL"
        )


def downgrade() -> None:
    with op.batch_alter_table("users") as batch_op:
        batch_op.drop_constraint("fk_users_restaurant_id", type_="foreignkey")
        batch_op.drop_index("ix_users_restaurant_id")
        batch_op.drop_column("restaurant_id")

    op.drop_index("ix_restaurants_owner_id", table_name="restaurants")
    op.drop_table("restaurants")
