from __future__ import annotations

from fastapi.testclient import TestClient
from sqlalchemy import create_engine, select
from sqlalchemy.orm import sessionmaker

from app.core.db import Base, get_db
from app.core.security import hash_password, verify_password
from app.main import create_app, seed_system_roles
from app.models.restaurant import AuditLog, RestaurantMember


def _make_test_client() -> tuple[TestClient, sessionmaker]:
    engine = create_engine("sqlite:///:memory:", connect_args={"check_same_thread": False})
    TestingSession = sessionmaker(bind=engine, autoflush=False, autocommit=False, expire_on_commit=False)
    Base.metadata.create_all(bind=engine)
    with TestingSession() as db:
        seed_system_roles(db)

    app = create_app()

    def override_get_db():
        db = TestingSession()
        try:
            yield db
        finally:
            db.close()

    app.dependency_overrides[get_db] = override_get_db
    return TestClient(app), TestingSession


def test_passlib_hashing() -> None:
    h1 = hash_password("BhattiPeak#2026")
    h2 = hash_password("BhattiPeak#2026")
    assert h1 != h2
    assert verify_password("BhattiPeak#2026", h1)
    assert not verify_password("WrongPass!99", h1)


def test_auth_login_refresh_rotation_and_rbac() -> None:
    client, _ = _make_test_client()

    # Bootstrap owner
    boot = client.post(
        "/api/auth/bootstrap-owner",
        json={
            "email": "maeyrung@gmail.com",
            "display_name": "Bhatti Owner",
            "password": "StrongOwnerPassword1",
        },
    )
    assert boot.status_code == 201
    boot_data = boot.json()
    assert boot_data["role"]["name"] == "OWNER"

    # Owner initializes base restaurant configuration
    rest = client.post(
        "/api/auth/restaurant",
        headers={"Authorization": f"Bearer {boot_data['access_token']}"},
        json={
            "name": "Bhatti & Hearth",
            "address": "Thamel, Kathmandu",
            "phone": "+977-9801000000",
        },
    )
    assert rest.status_code == 201
    rest_data = rest.json()
    assert rest_data["currency"] == "NPR"
    assert rest_data["table_count"] == 5

    # Register kitchen staff as owner
    reg = client.post(
        "/api/auth/register",
        headers={"Authorization": f"Bearer {boot_data['access_token']}"},
        json={
            "email": "cook@bhatti.np",
            "display_name": "Ram Cook",
            "role_id": "KITCHEN_STAFF",
            "password": "CookPassword123",
        },
    )
    assert reg.status_code == 201
    assert reg.json()["user"]["restaurant_id"] == rest_data["id"]

    # Login as cook
    login = client.post(
        "/api/auth/login",
        json={"email": "cook@bhatti.np", "password": "CookPassword123"},
    )
    assert login.status_code == 200
    tokens = login.json()
    assert tokens["active_restaurant_id"] == rest_data["id"]

    # Cook cannot modify restaurant settings or create restaurant config
    rest_forbidden = client.post(
        "/api/auth/restaurant",
        headers={"Authorization": f"Bearer {tokens['access_token']}"},
        json={"name": "Unauthorized"},
    )
    assert rest_forbidden.status_code == 403

    # Cook cannot register new staff (RBAC check)
    forbidden = client.post(
        "/api/auth/register",
        headers={"Authorization": f"Bearer {tokens['access_token']}"},
        json={
            "email": "other@bhatti.np",
            "display_name": "Other",
            "role_id": "KITCHEN_STAFF",
            "password": "OtherPassword123",
        },
    )
    assert forbidden.status_code == 403

    # Cook cannot read audit logs
    audit_forbidden = client.get(
        "/api/auth/audit-logs",
        headers={"Authorization": f"Bearer {tokens['access_token']}"},
    )
    assert audit_forbidden.status_code == 403

    # Refresh token rotates cleanly
    refreshed = client.post(
        "/api/auth/refresh-token",
        json={"refresh_token": tokens["refresh_token"]},
    )
    assert refreshed.status_code == 200
    new_tokens = refreshed.json()
    assert new_tokens["refresh_token"] != tokens["refresh_token"]
    assert new_tokens["active_restaurant_id"] == rest_data["id"]

    # Replaying old refresh token revokes family
    replay = client.post(
        "/api/auth/refresh-token",
        json={"refresh_token": tokens["refresh_token"]},
    )
    assert replay.status_code == 401
    revoked_next = client.post(
        "/api/auth/refresh-token",
        json={"refresh_token": new_tokens["refresh_token"]},
    )
    assert revoked_next.status_code == 401

    # Fresh login and explicit /logout revokes refresh token
    login2 = client.post(
        "/api/auth/login",
        json={"email": "cook@bhatti.np", "password": "CookPassword123"},
    )
    assert login2.status_code == 200
    rt2 = login2.json()["refresh_token"]
    logout_res = client.post("/api/auth/logout", json={"refresh_token": rt2})
    assert logout_res.status_code == 200
    assert logout_res.json() == {"ok": True}
    after_logout = client.post("/api/auth/refresh-token", json={"refresh_token": rt2})
    assert after_logout.status_code == 401


def test_multitenant_switching_and_audit_logging() -> None:
    client, SessionLocal = _make_test_client()

    boot = client.post(
        "/api/auth/bootstrap-owner",
        json={
            "email": "owner@bhatti.np",
            "display_name": "Multi Owner",
            "password": "StrongOwnerPassword1",
        },
    )
    assert boot.status_code == 201
    owner_token = boot.json()["access_token"]

    # Create two restaurants for the same owner
    r1 = client.post(
        "/api/auth/restaurant",
        headers={"Authorization": f"Bearer {owner_token}"},
        json={"name": "Bhatti Thamel", "currency": "NPR", "table_count": 6},
    ).json()
    r2 = client.post(
        "/api/auth/restaurant",
        headers={"Authorization": f"Bearer {owner_token}"},
        json={"name": "Bhatti Patan", "currency": "NPR", "table_count": 10},
    ).json()

    # Owner holds memberships in both tenants
    me_res = client.get("/api/auth/me", headers={"Authorization": f"Bearer {owner_token}"})
    assert me_res.status_code == 200
    assert len(me_res.json()["memberships"]) == 2

    # Register staff specifically under second restaurant
    reg = client.post(
        "/api/auth/register",
        headers={"Authorization": f"Bearer {owner_token}"},
        json={
            "email": "patan.cook@bhatti.np",
            "display_name": "Patan Cook",
            "role_id": "KITCHEN_STAFF",
            "password": "CookPassword123",
            "restaurant_id": r2["id"],
        },
    )
    assert reg.status_code == 201
    assert reg.json()["user"]["restaurant_id"] == r2["id"]

    # Staff cannot log into r1 (no membership)
    denied = client.post(
        "/api/auth/login",
        json={
            "email": "patan.cook@bhatti.np",
            "password": "CookPassword123",
            "restaurant_id": r1["id"],
        },
    )
    assert denied.status_code == 403

    # Owner can log into r1 and switch context to r2 on refresh
    owner_r1 = client.post(
        "/api/auth/login",
        json={
            "email": "owner@bhatti.np",
            "password": "StrongOwnerPassword1",
            "restaurant_id": r1["id"],
        },
    )
    assert owner_r1.status_code == 200
    assert owner_r1.json()["active_restaurant_id"] == r1["id"]

    switched = client.post(
        "/api/auth/refresh-token",
        json={
            "refresh_token": owner_r1.json()["refresh_token"],
            "restaurant_id": r2["id"],
        },
    )
    assert switched.status_code == 200
    assert switched.json()["active_restaurant_id"] == r2["id"]

    # Wrong password emits LOGIN_FAILED audit event
    bad_pw = client.post(
        "/api/auth/login",
        json={"email": "owner@bhatti.np", "password": "WrongPassword999"},
    )
    assert bad_pw.status_code == 401

    # Owner can inspect audit logs for r2
    logs_r2 = client.get(
        f"/api/auth/audit-logs?restaurant_id={r2['id']}",
        headers={"Authorization": f"Bearer {switched.json()['access_token']}"},
    )
    assert logs_r2.status_code == 200
    actions_r2 = {row["action"] for row in logs_r2.json()}
    assert "RESTAURANT_CREATED" in actions_r2
    assert "STAFF_REGISTERED" in actions_r2
    assert "TOKEN_REFRESHED" in actions_r2

    with SessionLocal() as db:
        memberships = db.scalars(select(RestaurantMember)).all()
        assert len(memberships) == 3
        all_actions = {row.action for row in db.scalars(select(AuditLog)).all()}
        assert {"OWNER_BOOTSTRAPPED", "RESTAURANT_CREATED", "STAFF_REGISTERED", "LOGIN_FAILED"} <= all_actions


def test_tables_and_restaurant_settings_multitenancy() -> None:
    client, _ = _make_test_client()

    boot = client.post(
        "/api/auth/bootstrap-owner",
        json={
            "email": "owner2@bhatti.np",
            "display_name": "Settings Owner",
            "password": "StrongOwnerPassword1",
        },
    )
    assert boot.status_code == 201
    owner_token = boot.json()["access_token"]

    r1 = client.post(
        "/api/auth/restaurant",
        headers={"Authorization": f"Bearer {owner_token}"},
        json={"name": "Bhatti Lakeside", "currency": "NPR", "table_count": 3},
    ).json()
    r2 = client.post(
        "/api/auth/restaurant",
        headers={"Authorization": f"Bearer {owner_token}"},
        json={"name": "Bhatti Jhamsikhel", "currency": "NPR", "table_count": 2},
    ).json()

    # Default tables and settings are seeded on restaurant creation
    t1_list = client.get(
        f"/api/restaurant/tables?restaurant_id={r1['id']}",
        headers={"Authorization": f"Bearer {owner_token}"},
    )
    assert t1_list.status_code == 200
    assert len(t1_list.json()) == 3
    assert t1_list.json()[0]["label"] == "Table 1"

    # Owner updates settings on r2 and adds a new table
    patch_settings = client.patch(
        f"/api/restaurant/settings?restaurant_id={r2['id']}",
        headers={"Authorization": f"Bearer {owner_token}"},
        json={"vat_rate_bps": 1300, "auto_accept_qr_orders": True, "receipt_footer": "Dhanyabad!"},
    )
    assert patch_settings.status_code == 200
    assert patch_settings.json()["auto_accept_qr_orders"] is True
    assert patch_settings.json()["receipt_footer"] == "Dhanyabad!"

    new_table = client.post(
        f"/api/restaurant/tables?restaurant_id={r2['id']}",
        headers={"Authorization": f"Bearer {owner_token}"},
        json={"table_number": 3, "label": "Patio 3", "capacity": 6},
    )
    assert new_table.status_code == 201
    assert new_table.json()["capacity"] == 6

    # Kitchen staff in r1 cannot access r2 tables/settings or update r1 settings
    client.post(
        "/api/auth/register",
        headers={"Authorization": f"Bearer {owner_token}"},
        json={
            "email": "lakeside.cook@bhatti.np",
            "display_name": "Lakeside Cook",
            "role_id": "KITCHEN_STAFF",
            "password": "CookPassword123",
            "restaurant_id": r1["id"],
        },
    )
    staff_login = client.post(
        "/api/auth/login",
        json={"email": "lakeside.cook@bhatti.np", "password": "CookPassword123"},
    ).json()
    staff_token = staff_login["access_token"]

    cross_tenant = client.get(
        f"/api/restaurant/tables?restaurant_id={r2['id']}",
        headers={"Authorization": f"Bearer {staff_token}"},
    )
    assert cross_tenant.status_code == 403

    staff_patch = client.patch(
        "/api/restaurant/settings",
        headers={"Authorization": f"Bearer {staff_token}"},
        json={"receipt_footer": "Hacked"},
    )
    assert staff_patch.status_code == 403

