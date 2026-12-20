from datetime import datetime, timezone
from typing import List, Optional
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session
from backend.app.database.session import get_db
from backend.app.models.kitchen import KitchenOrderItem, KitchenStation
from backend.app.models.restaurant import Order, OrderItem
from backend.app.models.user import User
from backend.app.api.deps import get_current_user, RequireRoles
from backend.app.sockets.connection_manager import manager

router = APIRouter(prefix="/kitchen", tags=["Kitchen Display System (KDS)"])

@router.get("/stations")
def list_stations(db: Session = Depends(get_db)):
    return db.query(KitchenStation).filter(KitchenStation.is_active == True).all()

@router.get("/orders")
def get_kitchen_tickets(
    station_id: Optional[str] = None,
    status: Optional[str] = None,
    db: Session = Depends(get_db),
    _role=Depends(RequireRoles(["chef", "admin"]))
):
    query = db.query(KitchenOrderItem).join(OrderItem).join(Order)
    if station_id:
        query = query.filter(KitchenOrderItem.kitchen_station_id == station_id)
    if status:
        query = query.filter(KitchenOrderItem.status == status)
    else:
        # Default: show active non-ready items
        query = query.filter(KitchenOrderItem.status.in_(["new", "accepted", "preparing"]))

    items = query.order_by(Order.created_at.asc()).all()
    tickets = []
    for ki in items:
        oi = ki.order_item
        ord_obj = oi.order
        tickets.append({
            "kitchen_item_id": ki.id,
            "order_id": ord_obj.id,
            "order_number": ord_obj.order_number,
            "order_type": ord_obj.order_type,
            "table_number": ord_obj.table.table_number if ord_obj.table else None,
            "room_number": ord_obj.room_booking.room.room_number if ord_obj.room_booking and ord_obj.room_booking.room else None,
            "waiter_name": ord_obj.waiter.full_name if ord_obj.waiter else "Waiter",
            "food_item_name": oi.menu_item.name if oi.menu_item else "Item",
            "quantity": oi.quantity,
            "cooking_notes": oi.cooking_notes,
            "special_instructions": ord_obj.special_instructions,
            "station_name": ki.kitchen_station.name if ki.kitchen_station else "Kitchen",
            "status": ki.status,
            "created_at": ord_obj.created_at,
            "accepted_at": ki.accepted_at
        })
    return tickets

@router.patch("/items/{kitchen_item_id}/status")
async def update_kitchen_item_status(
    kitchen_item_id: str,
    status: str,  # accepted, preparing, ready
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    ki = db.query(KitchenOrderItem).filter(KitchenOrderItem.id == kitchen_item_id).first()
    if not ki:
        raise HTTPException(status_code=404, detail="Kitchen item not found")

    ki.status = status
    ki.chef_id = current_user.id
    now = datetime.now(timezone.utc)

    if status == "accepted" and not ki.accepted_at:
        ki.accepted_at = now
    elif status == "ready":
        ki.ready_at = now

    # Also update the parent OrderItem status
    ki.order_item.item_status = status

    # Check if ALL items in the parent Order are ready
    order = ki.order_item.order
    all_order_items = db.query(OrderItem).filter(OrderItem.order_id == order.id).all()
    all_ready = all(itm.item_status == "ready" for itm in all_order_items)
    food_item_name = ki.order_item.menu_item.name if ki.order_item and ki.order_item.menu_item else "Dish"
    table_number = order.table.table_number if order.table else None
    room_number = order.room_booking.room.room_number if order.room_booking and order.room_booking.room else None

    if all_ready:
        order.status = "ready"
        db.commit()

        # Emit ORDER_READY notification to Waiter Mobile!
        ready_payload = {
            "order_id": order.id,
            "order_number": order.order_number,
            "order_item_id": ki.order_item.id,
            "kitchen_item_id": ki.id,
            "food_item_name": food_item_name,
            "quantity": ki.order_item.quantity,
            "table_number": table_number,
            "room_number": room_number,
            "waiter_id": order.waiter_id,
            "status": "ready",
            "all_order_items_ready": True,
            "message": f"{food_item_name} is ready!",
        }
        await manager.broadcast("ORDER_READY", ready_payload, channel="orders")
    else:
        db.commit()
        if status == "ready":
            await manager.broadcast("DISH_READY", {
                "order_id": order.id,
                "order_number": order.order_number,
                "order_item_id": ki.order_item.id,
                "kitchen_item_id": ki.id,
                "food_item_name": food_item_name,
                "quantity": ki.order_item.quantity,
                "table_number": table_number,
                "room_number": room_number,
                "waiter_id": order.waiter_id,
                "status": "ready",
                "all_order_items_ready": False,
                "message": f"{food_item_name} is ready!",
            }, channel="orders")

    # Broadcast item status change
    await manager.broadcast("KITCHEN_ITEM_UPDATED", {
        "kitchen_item_id": ki.id,
        "order_item_id": ki.order_item.id,
        "new_status": status,
        "order_id": order.id,
        "order_number": order.order_number,
        "food_item_name": food_item_name,
        "quantity": ki.order_item.quantity,
        "table_number": table_number,
        "room_number": room_number,
        "waiter_id": order.waiter_id,
        "all_order_items_ready": all_ready,
    }, channel="kitchen")

    return {
        "message": f"{food_item_name} is ready!" if status == "ready" else f"Item status updated to {status}",
        "food_item_name": food_item_name,
        "order_number": order.order_number,
        "all_order_items_ready": all_ready
    }
