from fastapi import APIRouter
from backend.app.api.v1.auth import router as auth_router
from backend.app.api.v1.dashboard import router as dashboard_router
from backend.app.api.v1.rooms import router as rooms_router
from backend.app.api.v1.reservations import router as reservations_router
from backend.app.api.v1.tables import router as tables_router
from backend.app.api.v1.menu import router as menu_router
from backend.app.api.v1.diseases import router as diseases_router
from backend.app.api.v1.orders import router as orders_router
from backend.app.api.v1.kitchen import router as kitchen_router
from backend.app.api.v1.billing import router as billing_router
from backend.app.api.v1.inventory import router as inventory_router
from backend.app.api.v1.reports import router as reports_router
from backend.app.api.v1.sync import router as sync_router

api_v1_router = APIRouter()

api_v1_router.include_router(auth_router)
api_v1_router.include_router(dashboard_router)
api_v1_router.include_router(rooms_router)
api_v1_router.include_router(reservations_router)
api_v1_router.include_router(tables_router)
api_v1_router.include_router(menu_router)
api_v1_router.include_router(diseases_router)
api_v1_router.include_router(orders_router)
api_v1_router.include_router(kitchen_router)
api_v1_router.include_router(billing_router)
api_v1_router.include_router(inventory_router)
api_v1_router.include_router(reports_router)
api_v1_router.include_router(sync_router)
