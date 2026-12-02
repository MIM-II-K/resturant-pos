from __future__ import annotations

from datetime import datetime, timezone
from fastapi import HTTPException, status
from sqlalchemy import func, select, update
from sqlalchemy.orm import Session

from ..core.security import (
    create_access_token,
    create_refresh_token,
    decode_access_token,
    decode_refresh_token,
    hash_password,
    verify_dummy_password,
    verify_password,
)
from ..models.auth import RefreshToken, Role, User
from ..models.restaurant import (
    AuditLog,
    Restaurant,
    RestaurantMember,
    RestaurantSettings,
    RestaurantTable,
)
from ..schemas.auth import (
    AuditLogOut,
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


class AuthService:
    """Authentication, multi-tenant membership, and audit logging service."""

    @staticmethod
    def record_audit_log(
        db: Session,
        *,
        restaurant_id: str | None,
        actor_user_id: str | None,
        actor_email: str,
        actor_role: str,
        action: str,
        entity_type: str,
        entity_id: str,
        details: str,
        ip_address: str | None = None,
    ) -> None:
        db.add(
            AuditLog(
                restaurant_id=restaurant_id,
                actor_user_id=actor_user_id,
                actor_email=actor_email,
                actor_role=actor_role,
                action=action,
                entity_type=entity_type,
                entity_id=entity_id,
                details=details,
                ip_address=ip_address,
            )
        )

    @staticmethod
    def resolve_tenant_context(
        db: Session,
        user: User,
        requested_restaurant_id: str | None = None,
    ) -> tuple[str | None, Role]:
        target_rest_id = requested_restaurant_id or user.restaurant_id
        if not target_rest_id:
            return None, user.role

        membership = db.scalar(
            select(RestaurantMember).where(
                RestaurantMember.restaurant_id == target_rest_id,
                RestaurantMember.user_id == user.id,
                RestaurantMember.active.is_(True),
            )
        )
        if not membership:
            if requested_restaurant_id:
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="User does not have active membership in the requested restaurant.",
                )
            return None, user.role

        return membership.restaurant_id, membership.role

    @classmethod
    def issue_token_pair(
        cls,
        db: Session,
        user: User,
        *,
        active_restaurant_id: str | None,
        effective_role: Role,
        family_id: str | None = None,
    ) -> TokenPairResponse:
        access_token, _access_jti, access_ttl = create_access_token(
            user_id=user.id,
            email=user.email,
            role=effective_role.name,
            permissions=list(effective_role.permissions or []),
            restaurant_id=active_restaurant_id,
        )
        refresh_token, refresh_jti, fam, expires_at, refresh_ttl = create_refresh_token(
            user_id=user.id,
            email=user.email,
            role=effective_role.name,
            restaurant_id=active_restaurant_id,
            family_id=family_id,
        )

        db.add(
            RefreshToken(
                jti=refresh_jti,
                family_id=fam,
                user_id=user.id,
                used=False,
                revoked=False,
                expires_at=expires_at,
            )
        )
        db.commit()

        return TokenPairResponse(
            access_token=access_token,
            refresh_token=refresh_token,
            expires_in_seconds=access_ttl,
            refresh_expires_in_seconds=refresh_ttl,
            active_restaurant_id=active_restaurant_id,
            user=UserOut.model_validate(user),
            role=RoleOut.model_validate(effective_role),
        )

    @staticmethod
    def list_roles(db: Session) -> list[RoleOut]:
        roles = db.scalars(select(Role).order_by(Role.id)).all()
        return [RoleOut.model_validate(r) for r in roles]

    @staticmethod
    def get_status(db: Session) -> AuthStatusResponse:
        owner_count = (
            db.scalar(select(func.count(User.id)).where(User.role_id == "OWNER", User.active.is_(True)))
            or 0
        )
        role_count = db.scalar(select(func.count(Role.id))) or 0
        user_count = db.scalar(select(func.count(User.id))) or 0
        restaurant_count = db.scalar(select(func.count(Restaurant.id))) or 0
        return AuthStatusResponse(
            owner_claimed=owner_count > 0,
            role_count=role_count,
            user_count=user_count,
            restaurant_count=restaurant_count,
        )

    @classmethod
    def bootstrap_owner(
        cls,
        db: Session,
        payload: OwnerBootstrapRequest,
        *,
        ip_address: str | None = None,
    ) -> TokenPairResponse:
        existing_owner = db.scalar(select(User).where(User.role_id == "OWNER", User.active.is_(True)))
        if existing_owner:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Owner account is already initialized. Please sign in.",
            )

        normalized_email = payload.email.strip().lower()
        if db.scalar(select(User).where(User.email == normalized_email)):
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="An account with that email already exists.",
            )

        owner_role = db.get(Role, "OWNER")
        if not owner_role:
            raise HTTPException(
                status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                detail="System OWNER role missing.",
            )

        user = User(
            email=normalized_email,
            display_name=payload.display_name.strip(),
            password_hash=hash_password(payload.password),
            role_id=owner_role.id,
            active=True,
            auth_provider="LOCAL_JWT",
        )
        db.add(user)
        db.flush()

        cls.record_audit_log(
            db,
            restaurant_id=None,
            actor_user_id=user.id,
            actor_email=user.email,
            actor_role=owner_role.name,
            action="OWNER_BOOTSTRAPPED",
            entity_type="user",
            entity_id=user.id,
            details="Initial restaurant owner account bootstrapped.",
            ip_address=ip_address,
        )
        db.commit()
        db.refresh(user)
        return cls.issue_token_pair(
            db,
            user,
            active_restaurant_id=None,
            effective_role=owner_role,
        )

    @classmethod
    def login(
        cls,
        db: Session,
        payload: LoginRequest,
        *,
        ip_address: str | None = None,
    ) -> TokenPairResponse:
        normalized_email = payload.email.strip().lower()
        user = db.scalar(select(User).where(User.email == normalized_email))
        if not user:
            verify_dummy_password(payload.password)
            cls.record_audit_log(
                db,
                restaurant_id=payload.restaurant_id,
                actor_user_id=None,
                actor_email=normalized_email,
                actor_role="ANONYMOUS",
                action="LOGIN_FAILED",
                entity_type="user",
                entity_id=normalized_email,
                details="Failed login attempt for unknown email.",
                ip_address=ip_address,
            )
            db.commit()
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid email or password.")

        if not verify_password(payload.password, user.password_hash):
            cls.record_audit_log(
                db,
                restaurant_id=user.restaurant_id,
                actor_user_id=user.id,
                actor_email=user.email,
                actor_role=user.role.name,
                action="LOGIN_FAILED",
                entity_type="user",
                entity_id=user.id,
                details="Failed login attempt due to invalid password.",
                ip_address=ip_address,
            )
            db.commit()
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid email or password.")

        if not user.active:
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Account is deactivated.")

        active_restaurant_id, effective_role = cls.resolve_tenant_context(
            db, user, payload.restaurant_id
        )
        cls.record_audit_log(
            db,
            restaurant_id=active_restaurant_id,
            actor_user_id=user.id,
            actor_email=user.email,
            actor_role=effective_role.name,
            action="USER_LOGIN",
            entity_type="user",
            entity_id=user.id,
            details="Password verified and JWT token pair issued.",
            ip_address=ip_address,
        )
        db.commit()
        return cls.issue_token_pair(
            db,
            user,
            active_restaurant_id=active_restaurant_id,
            effective_role=effective_role,
        )

    @classmethod
    def refresh_token(
        cls,
        db: Session,
        payload: RefreshTokenRequest,
        *,
        ip_address: str | None = None,
    ) -> TokenPairResponse:
        try:
            claims = decode_refresh_token(payload.refresh_token)
        except Exception:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Invalid or expired refresh token.",
            )

        jti = claims["jti"]
        family_id = claims["family_id"]
        user_id = claims["sub"]

        token_row = db.scalar(select(RefreshToken).where(RefreshToken.jti == jti))
        if not token_row or token_row.family_id != family_id or token_row.user_id != user_id:
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Unknown refresh token.")

        user = db.get(User, user_id)

        if token_row.used:
            db.execute(
                update(RefreshToken).where(RefreshToken.family_id == family_id).values(revoked=True)
            )
            cls.record_audit_log(
                db,
                restaurant_id=user.restaurant_id if user else None,
                actor_user_id=user.id if user else None,
                actor_email=user.email if user else claims.get("email", "unknown"),
                actor_role=user.role.name if user else claims.get("role", "UNKNOWN"),
                action="TOKEN_REUSE_REVOKED",
                entity_type="refresh_token",
                entity_id=family_id,
                details="Detected reuse of rotated refresh token; revoked entire token family.",
                ip_address=ip_address,
            )
            db.commit()
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Refresh token reuse detected. Session revoked.",
            )

        expires_at = token_row.expires_at
        if expires_at.tzinfo is None:
            expires_at = expires_at.replace(tzinfo=timezone.utc)

        if token_row.revoked or expires_at <= datetime.now(timezone.utc):
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Refresh token expired or revoked.",
            )

        if not user or not user.active:
            db.execute(
                update(RefreshToken).where(RefreshToken.family_id == family_id).values(revoked=True)
            )
            db.commit()
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Account is inactive or missing.")

        requested_tenant = payload.restaurant_id or claims.get("restaurant_id")
        active_restaurant_id, effective_role = cls.resolve_tenant_context(
            db, user, requested_tenant
        )

        token_row.used = True
        db.add(token_row)
        cls.record_audit_log(
            db,
            restaurant_id=active_restaurant_id,
            actor_user_id=user.id,
            actor_email=user.email,
            actor_role=effective_role.name,
            action="TOKEN_REFRESHED",
            entity_type="refresh_token",
            entity_id=family_id,
            details="Rotated single-use refresh token and issued fresh access token.",
            ip_address=ip_address,
        )
        db.commit()

        return cls.issue_token_pair(
            db,
            user,
            active_restaurant_id=active_restaurant_id,
            effective_role=effective_role,
            family_id=family_id,
        )

    @classmethod
    def logout(
        cls,
        db: Session,
        *,
        payload: LogoutRequest | None,
        authorization: str | None,
        ip_address: str | None = None,
    ) -> dict[str, bool]:
        if payload and payload.refresh_token:
            try:
                claims = decode_refresh_token(payload.refresh_token)
                db.execute(
                    update(RefreshToken)
                    .where(RefreshToken.family_id == claims["family_id"])
                    .values(revoked=True)
                )
                cls.record_audit_log(
                    db,
                    restaurant_id=claims.get("restaurant_id"),
                    actor_user_id=claims.get("sub"),
                    actor_email=claims.get("email", "unknown"),
                    actor_role=claims.get("role", "UNKNOWN"),
                    action="USER_LOGOUT",
                    entity_type="refresh_token",
                    entity_id=claims["family_id"],
                    details="Revoked refresh token family on logout.",
                    ip_address=ip_address,
                )
                db.commit()
            except Exception:
                pass
        elif authorization and authorization.startswith("Bearer "):
            token = authorization.split(" ", 1)[1].strip()
            try:
                claims = decode_access_token(token)
                db.execute(
                    update(RefreshToken)
                    .where(RefreshToken.user_id == claims["sub"])
                    .values(revoked=True)
                )
                cls.record_audit_log(
                    db,
                    restaurant_id=claims.get("restaurant_id"),
                    actor_user_id=claims.get("sub"),
                    actor_email=claims.get("email", "unknown"),
                    actor_role=claims.get("role", "UNKNOWN"),
                    action="USER_LOGOUT",
                    entity_type="user",
                    entity_id=claims["sub"],
                    details="Revoked all active user refresh tokens on logout.",
                    ip_address=ip_address,
                )
                db.commit()
            except Exception:
                pass
        return {"ok": True}

    @classmethod
    def register_staff(
        cls,
        db: Session,
        payload: UserRegisterRequest,
        *,
        actor: User,
        actor_restaurant_id: str | None,
        ip_address: str | None = None,
    ) -> dict:
        target_restaurant_id = payload.restaurant_id or actor_restaurant_id or actor.restaurant_id
        if payload.restaurant_id:
            # Verify actor holds OWNER membership in target tenant
            _, target_role = cls.resolve_tenant_context(db, actor, payload.restaurant_id)
            if target_role.name != "OWNER":
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="Only an OWNER of the target restaurant can register staff.",
                )

        normalized_email = payload.email.strip().lower()
        if db.scalar(select(User).where(User.email == normalized_email)):
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="A user with this email already exists.",
            )

        role = db.get(Role, payload.role_id)
        if not role:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=f"Unknown role: {payload.role_id}")

        user = User(
            email=normalized_email,
            display_name=payload.display_name.strip(),
            password_hash=hash_password(payload.password),
            role_id=role.id,
            restaurant_id=target_restaurant_id,
            active=True,
            auth_provider="LOCAL_JWT",
        )
        db.add(user)
        db.flush()

        if target_restaurant_id:
            db.add(
                RestaurantMember(
                    restaurant_id=target_restaurant_id,
                    user_id=user.id,
                    role_id=role.id,
                    active=True,
                )
            )

        cls.record_audit_log(
            db,
            restaurant_id=target_restaurant_id,
            actor_user_id=actor.id,
            actor_email=actor.email,
            actor_role=actor.role.name,
            action="STAFF_REGISTERED",
            entity_type="user",
            entity_id=user.id,
            details=f"Registered {user.email} with role {role.name}.",
            ip_address=ip_address,
        )
        db.commit()
        db.refresh(user)
        return {
            "user": UserOut.model_validate(user),
            "role": RoleOut.model_validate(role),
        }

    @classmethod
    def create_restaurant(
        cls,
        db: Session,
        payload: RestaurantConfigCreate,
        *,
        owner: User,
        ip_address: str | None = None,
    ) -> RestaurantConfigOut:
        restaurant = Restaurant(
            name=payload.name.strip(),
            address=payload.address.strip(),
            phone=payload.phone.strip(),
            owner_id=owner.id,
            timezone=payload.timezone.strip(),
            currency=payload.currency.strip().upper(),
            vat_rate_bps=payload.vat_rate_bps,
            service_charge_bps=payload.service_charge_bps,
            prices_include_vat=payload.prices_include_vat,
            round_cash_to_rupee=payload.round_cash_to_rupee,
            allow_negative_stock_override=payload.allow_negative_stock_override,
            qr_ordering_enabled=payload.qr_ordering_enabled,
            table_count=payload.table_count,
        )
        db.add(restaurant)
        db.flush()

        db.add(
            RestaurantMember(
                restaurant_id=restaurant.id,
                user_id=owner.id,
                role_id="OWNER",
                active=True,
            )
        )
        db.add(
            RestaurantSettings(
                restaurant_id=restaurant.id,
                timezone=restaurant.timezone,
                currency=restaurant.currency,
                vat_rate_bps=restaurant.vat_rate_bps,
                service_charge_bps=restaurant.service_charge_bps,
                prices_include_vat=restaurant.prices_include_vat,
                round_cash_to_rupee=restaurant.round_cash_to_rupee,
                allow_negative_stock_override=restaurant.allow_negative_stock_override,
                qr_ordering_enabled=restaurant.qr_ordering_enabled,
            )
        )
        for table_num in range(1, restaurant.table_count + 1):
            db.add(
                RestaurantTable(
                    restaurant_id=restaurant.id,
                    table_number=table_num,
                    label=f"Table {table_num}",
                    capacity=4,
                    status="AVAILABLE",
                    active=True,
                )
            )

        if not owner.restaurant_id:
            owner.restaurant_id = restaurant.id
            db.add(owner)

        cls.record_audit_log(
            db,
            restaurant_id=restaurant.id,
            actor_user_id=owner.id,
            actor_email=owner.email,
            actor_role=owner.role.name,
            action="RESTAURANT_CREATED",
            entity_type="restaurant",
            entity_id=restaurant.id,
            details=f"Initialized restaurant '{restaurant.name}' ({restaurant.table_count} tables, {restaurant.currency}).",
            ip_address=ip_address,
        )
        db.commit()
        db.refresh(restaurant)
        return RestaurantConfigOut.model_validate(restaurant)

    @staticmethod
    def list_memberships(db: Session, user_id: str) -> list[RestaurantMemberOut]:
        rows = db.scalars(
            select(RestaurantMember).where(
                RestaurantMember.user_id == user_id,
                RestaurantMember.active.is_(True),
            )
        ).all()
        return [RestaurantMemberOut.model_validate(r) for r in rows]

    @staticmethod
    def list_audit_logs(db: Session, restaurant_id: str, limit: int = 100) -> list[AuditLogOut]:
        safe_limit = max(1, min(500, limit))
        rows = db.scalars(
            select(AuditLog)
            .where(AuditLog.restaurant_id == restaurant_id)
            .order_by(AuditLog.created_at.desc())
            .limit(safe_limit)
        ).all()
        return [AuditLogOut.model_validate(r) for r in rows]
