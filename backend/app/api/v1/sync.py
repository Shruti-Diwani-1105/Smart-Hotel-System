from typing import List, Dict, Any
from datetime import datetime
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy.orm import Session
from backend.app.database.session import get_db
from backend.app.schemas.restaurant import OrderCreate
from backend.app.models.restaurant import Order
from backend.app.models.user import User
from backend.app.api.deps import get_current_user
from backend.app.api.v1.orders import create_order

router = APIRouter(prefix="/sync", tags=["Offline & Local Wi-Fi Synchronization"])

class SyncPushBatch(BaseModel):
    device_uuid: str
    client_timestamp: datetime
    queued_orders: List[OrderCreate]

@router.post("/push")
async def sync_push(
    payload: SyncPushBatch,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    """Reconciles offline queued orders submitted by mobile devices when network reconnects."""
    synced_order_numbers = []
    skipped_duplicates = []

    for ord_in in payload.queued_orders:
        if ord_in.idempotency_key:
            existing = db.query(Order).filter(Order.idempotency_key == ord_in.idempotency_key).first()
            if existing:
                skipped_duplicates.append(existing.order_number)
                continue

        # Execute order creation via standard service flow
        try:
            order_res = await create_order(payload=ord_in, db=db, current_user=current_user)
            synced_order_numbers.append(order_res.order_number)
        except Exception as e:
            # Continue processing next orders in batch
            continue

    return {
        "status": "success",
        "synced_count": len(synced_order_numbers),
        "synced_order_numbers": synced_order_numbers,
        "skipped_duplicate_count": len(skipped_duplicates),
        "skipped_duplicates": skipped_duplicates
    }

@router.get("/pull")
def sync_pull(
    since_timestamp: datetime,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    """Fetch delta orders and updates since the client's last synchronization timestamp."""
    recent_orders = db.query(Order).filter(Order.updated_at >= since_timestamp).all()
    return {
        "server_time": datetime.utcnow(),
        "delta_orders_count": len(recent_orders),
        "delta_orders": [{
            "id": o.id,
            "order_number": o.order_number,
            "status": o.status,
            "updated_at": o.updated_at
        } for o in recent_orders]
    }
