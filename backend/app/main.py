from __future__ import annotations

from contextlib import asynccontextmanager
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy.orm import Session

from .core.config import settings
from .core.db import Base, SessionLocal, engine
from .middleware.security import SecurityHeadersMiddleware
from .models.auth import Role, SYSTEM_ROLE_SPECS
from .routers.auth import router as auth_router
from .routers.restaurant import router as restaurant_router


def seed_system_roles(db: Session) -> None:
    for role_name, spec in SYSTEM_ROLE_SPECS.items():
        if not db.get(Role, role_name):
            db.add(
                Role(
                    id=role_name,
                    name=role_name,
                    display_name=spec["display_name"],
                    description=spec["description"],
                    permissions=spec["permissions"],
                    is_system=True,
                )
            )
    db.commit()


def init_db() -> None:
    Base.metadata.create_all(bind=engine)
    with SessionLocal() as db:
        seed_system_roles(db)


@asynccontextmanager
async def lifespan(_app: FastAPI):
    init_db()
    yield


def create_app() -> FastAPI:
    app = FastAPI(title=settings.app_name, lifespan=lifespan)

    app.add_middleware(SecurityHeadersMiddleware)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.allowed_origins,
        allow_credentials=False,
        allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
        allow_headers=["Authorization", "Content-Type"],
    )

    app.include_router(auth_router)
    app.include_router(restaurant_router)

    @app.get("/api/health")
    def health() -> dict[str, object]:
        return {"ok": True, "service": settings.app_name}

    return app


app = create_app()
