import uuid
from decimal import Decimal
from datetime import datetime, timezone
from typing import List, Optional
from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session
from backend.app.database.session import get_db
from backend.app.models.restaurant import Order, OrderItem, MenuItem, MenuVariant, Table
from backend.app.models.kitchen import KitchenOrderItem
from backend.app.models.hotel import RoomBooking, Customer
from backend.app.models.user import User
from backend.app.schemas.restaurant import OrderCreate, OrderResponse, OrderItemResponse
from backend.app.api.deps import get_current_user, RequireRoles
from backend.app.services.billing_calculator import round_paise
from backend.app.sockets.connection_manager import manager

router = APIRouter(prefix="/orders", tags=["Restaurant Orders"])

def generate_order_number() -> str:
    return f"ORD-{datetime.now().strftime('%y%m%d')}-{uuid.uuid4().hex[:4].upper()}"

def serialize_order(ord_obj: Order) -> OrderResponse:
    """Convert an Order ORM instance into an OrderResponse schema."""
    items = [
        OrderItemResponse(
            id=itm.id,
            menu_item_id=itm.menu_item_id,
            item_name=itm.menu_item.name if itm.menu_item else "Unknown",
            variant_name=None,
            quantity=itm.quantity,
            unit_price_paise=itm.unit_price_paise,
            tax_rate_percent=itm.tax_rate_percent,
            subtotal_paise=itm.subtotal_paise,
            tax_paise=itm.tax_paise,
            total_paise=itm.total_paise,
            cooking_notes=itm.cooking_notes,
            item_status=itm.item_status,
        )
        for itm in ord_obj.items
    ]
    return OrderResponse(
        id=ord_obj.id,
        order_number=ord_obj.order_number,
        order_type=ord_obj.order_type,
        table_id=ord_obj.table_id,
        table_number=ord_obj.table.table_number if ord_obj.table else None,
        room_booking_id=ord_obj.room_booking_id,
        room_number=ord_obj.room_booking.room.room_number if ord_obj.room_booking and ord_obj.room_booking.room else None,
        waiter_id=ord_obj.waiter_id,
        waiter_name=ord_obj.waiter.full_name if ord_obj.waiter else "Waiter",
        status=ord_obj.status,
        bill_requested=bool(ord_obj.bill_requested),
        bill_requested_at=ord_obj.bill_requested_at,
        bill_requested_by_id=ord_obj.bill_requested_by_id,
        bill_requested_by_name=ord_obj.bill_requested_by.full_name if ord_obj.bill_requested_by else None,
        subtotal_paise=ord_obj.subtotal_paise,
        tax_paise=ord_obj.tax_paise,
        total_paise=ord_obj.total_paise,
        special_instructions=ord_obj.special_instructions,
        created_at=ord_obj.created_at,
        items=items,
    )


@router.get("/", response_model=List[OrderResponse])
def list_orders(
    order_type: Optional[str] = None,
    status: Optional[str] = None,
    table_id: Optional[str] = None,
    room_booking_id: Optional[str] = None,
    bill_requested: Optional[bool] = None,
    db: Session = Depends(get_db)
):
    query = db.query(Order)
    if order_type:
        query = query.filter(Order.order_type == order_type)
    if status:
        query = query.filter(Order.status == status)
    if table_id:
        query = query.filter(Order.table_id == table_id)
    if room_booking_id:
        query = query.filter(Order.room_booking_id == room_booking_id)
    if bill_requested is not None:
        query = query.filter(Order.bill_requested == bill_requested)

    orders = query.order_by(Order.created_at.desc()).all()
    return [serialize_order(ord_obj) for ord_obj in orders]

@router.post("/", response_model=OrderResponse)
async def create_order(
    payload: OrderCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    # Idempotency check: prevent duplicate submission
    if payload.idempotency_key:
        existing_order = db.query(Order).filter(Order.idempotency_key == payload.idempotency_key).first()
        if existing_order:
            return serialize_order(existing_order)

    table = None
    if payload.order_type == "dine_in":
        if not payload.table_id:
            raise HTTPException(status_code=400, detail="Table ID is required for dine-in orders")
        table = db.query(Table).filter(Table.id == payload.table_id).first()
        if not table:
            raise HTTPException(status_code=404, detail="Table not found")
        table.status = "occupied"

    # Room Service validation
    booking = None
    if payload.order_type == "room_service":
        if not payload.room_booking_id:
            raise HTTPException(status_code=400, detail="Active Room Booking ID is required for room service")
        booking = db.query(RoomBooking).filter(
            RoomBooking.id == payload.room_booking_id,
            RoomBooking.status == "active"
        ).first()
        if not booking:
            raise HTTPException(status_code=400, detail="No active booking found for this room. Room must be checked in.")

    # Find or create customer if provided
    customer_id = None
    if booking:
        customer_id = booking.customer_id
    elif payload.customer_phone:
        cust = db.query(Customer).filter(Customer.phone == payload.customer_phone).first()
        if not cust:
            cust = Customer(name=payload.customer_name or "Walk-in Guest", phone=payload.customer_phone)
            db.add(cust)
            db.flush()
        customer_id = cust.id

    order = Order(
        order_number=generate_order_number(),
        order_type=payload.order_type,
        table_id=payload.table_id,
        room_booking_id=payload.room_booking_id,
        waiter_id=current_user.id,
        customer_id=customer_id,
        status="new",
        special_instructions=payload.special_instructions,
        idempotency_key=payload.idempotency_key
    )
    db.add(order)
    db.flush()

    total_subtotal = 0
    total_tax = 0

    order_items_out = []

    for item_in in payload.items:
        menu_item = db.query(MenuItem).filter(MenuItem.id == item_in.menu_item_id).first()
        if not menu_item or not menu_item.is_available:
            raise HTTPException(status_code=400, detail=f"Menu item not available: {item_in.menu_item_id}")

        unit_price = menu_item.base_price_paise
        if item_in.menu_variant_id:
            variant = db.query(MenuVariant).filter(
                MenuVariant.id == item_in.menu_variant_id,
                MenuVariant.menu_item_id == menu_item.id
            ).first()
            if variant:
                unit_price = variant.price_paise

        qty = max(1, item_in.quantity)
        subtotal = unit_price * qty
        tax_calc = Decimal(subtotal) * Decimal(menu_item.tax_rate_percent) / Decimal(100)
        item_tax = round_paise(tax_calc)
        item_total = subtotal + item_tax

        total_subtotal += subtotal
        total_tax += item_tax

        order_item = OrderItem(
            order_id=order.id,
            menu_item_id=menu_item.id,
            menu_variant_id=item_in.menu_variant_id,
            quantity=qty,
            unit_price_paise=unit_price,
            tax_rate_percent=menu_item.tax_rate_percent,
            subtotal_paise=subtotal,
            tax_paise=item_tax,
            total_paise=item_total,
            cooking_notes=item_in.cooking_notes,
            item_status="new"
        )
        db.add(order_item)
        db.flush()

        # Route item to its assigned kitchen station
        kitchen_item = KitchenOrderItem(
            order_item_id=order_item.id,
            kitchen_station_id=menu_item.kitchen_station_id,
            status="new"
        )
        db.add(kitchen_item)

        order_items_out.append(OrderItemResponse(
            id=order_item.id,
            menu_item_id=menu_item.id,
            item_name=menu_item.name,
            variant_name=None,
            quantity=qty,
            unit_price_paise=unit_price,
            tax_rate_percent=menu_item.tax_rate_percent,
            subtotal_paise=subtotal,
            tax_paise=item_tax,
            total_paise=item_total,
            cooking_notes=item_in.cooking_notes,
            item_status="new"
        ))

    order.subtotal_paise = total_subtotal
    order.tax_paise = total_tax
    order.total_paise = total_subtotal + total_tax

    db.commit()
    db.refresh(order)

    # Real-time WebSocket Broadcast
    socket_payload = {
        "order_id": order.id,
        "order_number": order.order_number,
        "order_type": order.order_type,
        "table_number": table.table_number if table else None,
        "room_number": booking.room.room_number if booking and booking.room else None,
        "waiter_name": current_user.full_name,
        "total_paise": order.total_paise,
        "items_count": len(payload.items)
    }
    await manager.broadcast("ORDER_CREATED", socket_payload, channel="orders")
    await manager.broadcast("NEW_KITCHEN_ORDER", socket_payload, channel="kitchen")

    return serialize_order(order)

@router.patch("/{order_id}/status")
async def update_order_status(
    order_id: str,
    status: str,
    db: Session = Depends(get_db),
    _role=Depends(RequireRoles(["waiter", "cashier", "admin"]))
):
    order = db.query(Order).filter(Order.id == order_id).first()
    if not order:
        raise HTTPException(status_code=404, detail="Order not found")
    order.status = status
    if status == "served":
        for itm in order.items:
            if itm.item_status != "cancelled":
                itm.item_status = "served"
    if status in ("completed", "cancelled"):
        order.bill_requested = False
        if order.table:
            other_active = db.query(Order).filter(
                Order.table_id == order.table_id,
                Order.id != order.id,
                Order.status.in_(["new", "accepted", "preparing", "ready", "served"])
            ).first()
            if not other_active:
                order.table.status = "available"
            elif other_active.bill_requested:
                order.table.status = "waiting_bill"
            else:
                order.table.status = "occupied"
    db.commit()

    await manager.broadcast("ORDER_STATUS_CHANGED", {
        "order_id": order.id,
        "order_number": order.order_number,
        "new_status": status
    }, channel="orders")

    return {"message": f"Order {order.order_number} status updated to {status}"}

@router.post("/{order_id}/bill-request")
async def request_bill(
    order_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    _role=Depends(RequireRoles(["waiter", "admin"]))
):
    order = db.query(Order).filter(Order.id == order_id).first()
    if not order:
        raise HTTPException(status_code=404, detail="Order not found")
    if order.status in ("completed", "cancelled"):
        raise HTTPException(status_code=400, detail=f"Cannot request bill for a {order.status} order")

    order.bill_requested = True
    order.bill_requested_at = order.bill_requested_at or datetime.now(timezone.utc)
    order.bill_requested_by_id = current_user.id

    if order.table:
        order.table.status = "waiting_bill"

    db.commit()
    db.refresh(order)

    await manager.broadcast("BILL_REQUESTED", {
        "order_id": order.id,
        "order_number": order.order_number,
        "order_type": order.order_type,
        "table_id": order.table_id,
        "table_number": order.table.table_number if order.table else None,
        "room_booking_id": order.room_booking_id,
        "room_number": order.room_booking.room.room_number if order.room_booking and order.room_booking.room else None,
        "waiter_id": order.waiter_id,
        "waiter_name": order.waiter.full_name if order.waiter else current_user.full_name,
        "requested_by_id": current_user.id,
        "requested_by_name": current_user.full_name,
        "total_paise": order.total_paise,
        "items_count": len(order.items),
        "bill_requested": True,
        "bill_requested_at": order.bill_requested_at.isoformat() if order.bill_requested_at else None,
    }, channel="billing")

    return {
        "message": "Bill requested successfully. Transferred to Cashier.",
        "order_id": order.id,
        "order_number": order.order_number,
        "table_id": order.table_id,
        "table_number": order.table.table_number if order.table else None,
        "table_status": order.table.status if order.table else None,
        "bill_requested": order.bill_requested,
        "bill_requested_at": order.bill_requested_at,
        "transferred_to_cashier": True,
    }
