import uuid
from datetime import date, datetime, timezone
from typing import Dict, List, Optional
from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import or_
from sqlalchemy.orm import Session, joinedload
from backend.app.config import settings
from backend.app.database.session import get_db
from backend.app.models.billing import Invoice, InvoiceItem, Payment, TaxConfiguration
from backend.app.models.hotel import RoomBooking, Customer, Room, RoomCategory
from backend.app.models.restaurant import Order, Table, MenuItem
from backend.app.models.user import User
from backend.app.schemas.billing import (
    BillingPreviewResponse, InvoiceCreate, PaymentCreate, InvoiceResponse,
    GstSettingsResponse, GstSettingsUpdate
)
from backend.app.schemas.restaurant import OrderResponse
from backend.app.api.v1.orders import serialize_order
from backend.app.services.billing_calculator import BillingCalculatorService
from backend.app.api.deps import get_current_user, RequireRoles
from backend.app.sockets.connection_manager import manager

router = APIRouter(prefix="/billing", tags=["Billing & Invoices"])

def generate_invoice_number() -> str:
    return f"INV-{datetime.now().strftime('%y%m%d')}-{uuid.uuid4().hex[:4].upper()}"


def serialize_invoice(
    inv: Invoice,
    db: Session,
    orders_by_id: Optional[Dict[str, Order]] = None,
) -> dict:
    """Serialize an Invoice with customer, room/table, items, and payment metadata."""
    booking = inv.room_booking
    room = booking.room if booking else None
    order = None
    if inv.order_id:
        if orders_by_id is not None:
            order = orders_by_id.get(inv.order_id)
        else:
            order = (
                db.query(Order)
                .options(joinedload(Order.table))
                .filter(Order.id == inv.order_id)
                .first()
            )

    return {
        "id": inv.id,
        "invoice_number": inv.invoice_number,
        "customer_id": inv.customer_id,
        "customer_name": inv.customer.name if inv.customer else None,
        "customer_phone": inv.customer.phone if inv.customer else None,
        "room_booking_id": inv.room_booking_id,
        "order_id": inv.order_id,
        "bill_type": "hotel_folio" if inv.room_booking_id else "restaurant",
        "room_id": room.id if room else None,
        "room_number": room.room_number if room else None,
        "table_id": order.table_id if order else None,
        "table_number": order.table.table_number if order and order.table else None,
        "order_number": order.order_number if order else None,
        "booking_code": booking.booking_code if booking else None,
        "created_by_name": inv.created_by.full_name if inv.created_by else None,
        "notes": inv.notes,
        "subtotal_paise": inv.subtotal_paise,
        "discount_paise": inv.discount_paise,
        "discount_reason": inv.discount_reason,
        "cgst_paise": inv.cgst_paise,
        "sgst_paise": inv.sgst_paise,
        "tax_paise": inv.tax_paise,
        "total_paise": inv.total_paise,
        "advance_adjusted_paise": inv.advance_adjusted_paise,
        "net_payable_paise": inv.net_payable_paise,
        "paid_amount_paise": inv.paid_amount_paise,
        "balance_amount_paise": inv.balance_amount_paise,
        "payment_status": inv.payment_status,
        "created_at": inv.created_at,
        "items": inv.items,
        "payments": [
            {
                "id": p.id,
                "invoice_id": p.invoice_id,
                "payment_type": p.payment_type,
                "payment_method": p.payment_method,
                "amount_paise": p.amount_paise,
                "transaction_reference": p.transaction_reference,
                "payment_time": p.payment_time,
                "received_by_name": p.received_by.full_name if p.received_by else None,
            }
            for p in inv.payments
        ],
    }


@router.get("/invoices", response_model=List[InvoiceResponse], dependencies=[Depends(RequireRoles(["cashier", "receptionist", "admin"]))])
def list_invoices(
    search: Optional[str] = Query(None),
    payment_status: Optional[str] = Query(None),
    bill_type: Optional[str] = Query(None),
    start_date: Optional[date] = Query(None),
    end_date: Optional[date] = Query(None),
    limit: int = Query(100, ge=1, le=500),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """List saved bills/invoices stored in the database, scoped by role."""
    query = (
        db.query(Invoice)
        .outerjoin(Customer, Invoice.customer_id == Customer.id)
        .options(
            joinedload(Invoice.customer),
            joinedload(Invoice.room_booking).joinedload(RoomBooking.room),
            joinedload(Invoice.created_by),
            joinedload(Invoice.items),
            joinedload(Invoice.payments).joinedload(Payment.received_by),
        )
    )

    user_role = current_user.role.name.lower() if current_user.role else ""
    if user_role == "receptionist":
        effective_bill_type = "hotel_folio"
    elif user_role == "cashier":
        effective_bill_type = "restaurant"
    else:
        effective_bill_type = bill_type

    if payment_status:
        query = query.filter(Invoice.payment_status == payment_status.strip().lower())

    if effective_bill_type == "hotel_folio":
        query = query.filter(Invoice.room_booking_id.isnot(None))
    elif effective_bill_type == "restaurant":
        query = query.filter(Invoice.room_booking_id.is_(None))

    if start_date:
        query = query.filter(Invoice.created_at >= datetime.combine(start_date, datetime.min.time()))
    if end_date:
        query = query.filter(Invoice.created_at <= datetime.combine(end_date, datetime.max.time()))

    if search and search.strip():
        term = f"%{search.strip()}%"
        query = query.filter(
            or_(
                Invoice.invoice_number.ilike(term),
                Customer.name.ilike(term),
                Customer.phone.ilike(term),
                Invoice.notes.ilike(term),
            )
        )

    invoices = query.order_by(Invoice.created_at.desc()).limit(limit).all()
    order_ids = [inv.order_id for inv in invoices if inv.order_id]
    orders_by_id: Dict[str, Order] = {}
    if order_ids:
        orders = (
            db.query(Order)
            .options(joinedload(Order.table))
            .filter(Order.id.in_(order_ids))
            .all()
        )
        orders_by_id = {o.id: o for o in orders}

    return [serialize_invoice(inv, db, orders_by_id=orders_by_id) for inv in invoices]


@router.get("/invoices/{invoice_id}", response_model=InvoiceResponse, dependencies=[Depends(RequireRoles(["cashier", "receptionist", "admin"]))])
def get_invoice_detail(
    invoice_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Retrieve a single stored bill/invoice with full line items and payment history."""
    inv = (
        db.query(Invoice)
        .options(
            joinedload(Invoice.customer),
            joinedload(Invoice.room_booking).joinedload(RoomBooking.room),
            joinedload(Invoice.created_by),
            joinedload(Invoice.items),
            joinedload(Invoice.payments).joinedload(Payment.received_by),
        )
        .filter(Invoice.id == invoice_id)
        .first()
    )
    if not inv:
        raise HTTPException(status_code=404, detail="Invoice not found")

    user_role = current_user.role.name.lower() if current_user.role else ""
    if user_role == "receptionist" and not inv.room_booking_id:
        raise HTTPException(status_code=403, detail="Receptionists can only view room bills")
    if user_role == "cashier" and inv.room_booking_id:
        raise HTTPException(status_code=403, detail="Cashiers can only view food bills")

    return serialize_invoice(inv, db)


@router.get("/bill-requests", response_model=List[OrderResponse], dependencies=[Depends(RequireRoles(["cashier", "admin"]))])
def list_transferred_bill_requests(db: Session = Depends(get_db)):
    """Return active orders whose bills have been requested by waiters and transferred to the cashier."""
    orders = (
        db.query(Order)
        .filter(
            Order.bill_requested == True,
            Order.status.notin_(["completed", "cancelled"]),
        )
        .order_by(Order.bill_requested_at.asc(), Order.created_at.asc())
        .all()
    )
    return [serialize_order(ord_obj) for ord_obj in orders]

@router.get("/preview", response_model=BillingPreviewResponse)
def get_billing_preview(
    table_id: Optional[str] = None,
    room_booking_id: Optional[str] = None,
    order_id: Optional[str] = None,
    db: Session = Depends(get_db)
):
    if room_booking_id:
        return BillingCalculatorService.compile_folio_preview(db, room_booking_id)
    
    if table_id:
        # Find active order for table
        active_order = db.query(Order).filter(
            Order.table_id == table_id,
            Order.status.in_(["new", "accepted", "preparing", "ready", "served"])
        ).first()
        if not active_order:
            raise HTTPException(status_code=404, detail="No active order for this table")
        order_id = active_order.id

    if order_id:
        return BillingCalculatorService.compile_order_preview(db, order_id)

    raise HTTPException(status_code=400, detail="Provide table_id, room_booking_id, or order_id")

@router.post("/invoices", response_model=InvoiceResponse, dependencies=[Depends(RequireRoles(["cashier", "receptionist", "admin"]))])
async def create_invoice(
    payload: InvoiceCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    user_role = current_user.role.name.lower() if current_user.role else ""
    if user_role == "receptionist" and (not payload.room_booking_id or payload.order_id):
        raise HTTPException(
            status_code=403,
            detail="Receptionists can only generate checkout invoices for room bookings"
        )

    if payload.room_booking_id:
        existing_booking_inv = db.query(Invoice).filter(Invoice.room_booking_id == payload.room_booking_id).first()
        if existing_booking_inv:
            raise HTTPException(
                status_code=400,
                detail=f"Invoice {existing_booking_inv.invoice_number} already generated for this room booking"
            )
        preview = BillingCalculatorService.compile_folio_preview(db, payload.room_booking_id)
        customer_id = preview["customer_id"]
    elif payload.order_id:
        existing_inv = db.query(Invoice).filter(Invoice.order_id == payload.order_id).first()
        if existing_inv:
            raise HTTPException(
                status_code=400,
                detail=f"Invoice {existing_inv.invoice_number} already generated for this order"
            )
        preview = BillingCalculatorService.compile_order_preview(db, payload.order_id)
        customer_id = preview["customer_id"]
    else:
        raise HTTPException(status_code=400, detail="Provide room_booking_id or order_id to generate invoice")

    if not customer_id:
        # Default customer if none assigned
        default_cust = db.query(Customer).first()
        customer_id = default_cust.id if default_cust else None

    # Calculate net payable with discount
    discount = payload.discount_paise
    gross = preview["gross_total_paise"]
    adv_adj = preview["advance_paid_paise"]
    net_payable = max(0, gross - discount - adv_adj)

    inv = Invoice(
        invoice_number=generate_invoice_number(),
        customer_id=customer_id,
        room_booking_id=payload.room_booking_id,
        order_id=payload.order_id,
        subtotal_paise=preview["subtotal_paise"],
        discount_paise=discount,
        discount_reason=payload.discount_reason,
        cgst_paise=preview["cgst_paise"],
        sgst_paise=preview["sgst_paise"],
        tax_paise=preview["total_tax_paise"],
        total_paise=gross - discount,
        advance_adjusted_paise=adv_adj,
        net_payable_paise=net_payable,
        paid_amount_paise=0,
        balance_amount_paise=net_payable,
        payment_status="paid" if net_payable == 0 else "pending",
        is_immutable=True,
        notes=payload.notes,
        created_by_user_id=current_user.id
    )
    db.add(inv)
    db.flush()

    # Create immutable invoice items
    for itm in preview["items"]:
        inv_item = InvoiceItem(
            invoice_id=inv.id,
            source_type=itm["source_type"],
            source_id=itm.get("source_id"),
            description=itm["description"],
            quantity=itm["quantity"],
            unit_price_paise=itm["unit_price_paise"],
            tax_rate_percent=itm["tax_rate_percent"],
            tax_paise=itm["tax_paise"],
            total_paise=itm["total_paise"]
        )
        db.add(inv_item)

    # If linked to order, mark order completed, clear bill request, and update table status
    if payload.order_id:
        order = db.query(Order).filter(Order.id == payload.order_id).first()
        if order:
            order.status = "completed"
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

    # If linked to room booking checkout
    checked_out_room_id = None
    checked_out_room_status = None
    if payload.room_booking_id:
        booking = db.query(RoomBooking).filter(RoomBooking.id == payload.room_booking_id).first()
        if booking:
            booking.status = "checked_out"
            booking.actual_check_out_time = datetime.now(timezone.utc)
            if booking.room:
                target_status = (payload.room_status_after_checkout or "cleaning").strip().lower()
                if target_status not in ("available", "cleaning"):
                    target_status = "cleaning"
                booking.room.status = target_status
                checked_out_room_id = booking.room.id
                checked_out_room_status = target_status
            room_orders = db.query(Order).filter(
                Order.room_booking_id == booking.id,
                Order.status.notin_(["completed", "cancelled"])
            ).all()
            for ro in room_orders:
                ro.status = "completed"
                ro.bill_requested = False

    db.commit()
    db.refresh(inv)

    await manager.broadcast("INVOICE_GENERATED", {
        "invoice_id": inv.id,
        "invoice_number": inv.invoice_number,
        "net_payable_paise": inv.net_payable_paise,
        "order_id": inv.order_id,
        "room_booking_id": inv.room_booking_id,
        "room_id": checked_out_room_id,
        "room_status": checked_out_room_status
    }, channel="billing")

    return serialize_invoice(inv, db)

@router.post("/payments", dependencies=[Depends(RequireRoles(["cashier", "receptionist", "admin"]))])
async def record_payment(
    payload: PaymentCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    if not payload.invoice_id and not payload.room_booking_id:
        raise HTTPException(status_code=400, detail="Provide invoice_id or room_booking_id")

    customer_id = payload.customer_id
    invoice = None

    if payload.invoice_id:
        invoice = db.query(Invoice).filter(Invoice.id == payload.invoice_id).first()
        if not invoice:
            raise HTTPException(status_code=404, detail="Invoice not found")
        customer_id = invoice.customer_id

    payment = Payment(
        invoice_id=payload.invoice_id,
        customer_id=customer_id,
        payment_type=payload.payment_type,
        payment_method=payload.payment_method,
        amount_paise=payload.amount_paise,
        transaction_reference=payload.transaction_reference,
        notes=payload.notes,
        received_by_user_id=current_user.id,
        payment_time=datetime.now(timezone.utc)
    )
    db.add(payment)

    if invoice:
        invoice.paid_amount_paise += payload.amount_paise
        invoice.balance_amount_paise = max(0, invoice.net_payable_paise - invoice.paid_amount_paise)
        if invoice.balance_amount_paise == 0:
            invoice.payment_status = "paid"
        else:
            invoice.payment_status = "partial"

    db.commit()

    await manager.broadcast("PAYMENT_RECORDED", {
        "payment_id": payment.id,
        "amount_paise": payment.amount_paise,
        "payment_method": payment.payment_method
    }, channel="billing")

    return {
        "message": "Payment recorded successfully",
        "payment_id": payment.id,
        "balance_remaining_paise": invoice.balance_amount_paise if invoice else 0
    }

@router.get("/invoices/{invoice_id}/receipt-text")
def get_thermal_receipt_text(invoice_id: str, db: Session = Depends(get_db)):
    """Generate ready-to-print formatted ESC/POS 80mm plaintext thermal receipt."""
    inv = db.query(Invoice).filter(Invoice.id == invoice_id).first()
    if not inv:
        raise HTTPException(status_code=404, detail="Invoice not found")

    sep = "=" * 42
    thin_sep = "-" * 42
    lines = [
        " SMART HOTEL SYSTEM ".center(42),
        " 108 Royal Heritage Blvd, New Delhi ".center(42),
        f" GSTIN: 07AAAAA0000A1Z5 ".center(42),
        f" Ph: +91 98765 43210 ".center(42),
        sep,
        f"TAX INVOICE: {inv.invoice_number}",
        f"Date: {inv.created_at.strftime('%d-%b-%Y %I:%M %p')}",
        f"Customer: {inv.customer.name if inv.customer else 'Guest'}",
        thin_sep,
        f"{'Item':<24} {'Qty':>4} {'Total':>12}",
        thin_sep
    ]

    for item in inv.items:
        desc = item.description[:23]
        total_str = f"₹{item.total_paise / 100:.2f}"
        lines.append(f"{desc:<24} {int(item.quantity):>4} {total_str:>12}")

    tax_rates = {float(item.tax_rate_percent) for item in inv.items if item.tax_rate_percent}
    if len(tax_rates) == 1:
        half_rate = next(iter(tax_rates)) / 2
        rate_suffix = f" ({half_rate:g}%)"
    else:
        rate_suffix = ""

    lines.extend([
        thin_sep,
        f"{'Subtotal:':<28} {f'₹{inv.subtotal_paise / 100:.2f}':>13}",
        f"{f'CGST{rate_suffix}:':<28} {f'₹{inv.cgst_paise / 100:.2f}':>13}",
        f"{f'SGST{rate_suffix}:':<28} {f'₹{inv.sgst_paise / 100:.2f}':>13}",
    ])

    if inv.discount_paise > 0:
        lines.append(f"{'Discount:':<28} {f'-₹{inv.discount_paise / 100:.2f}':>13}")
    if inv.advance_adjusted_paise > 0:
        lines.append(f"{'Advance Paid:':<28} {f'-₹{inv.advance_adjusted_paise / 100:.2f}':>13}")

    lines.extend([
        sep,
        f"{'TOTAL PAYABLE:':<26} {f'₹{inv.net_payable_paise / 100:.2f}':>15}",
        f"{'Paid Amount:':<28} {f'₹{inv.paid_amount_paise / 100:.2f}':>13}",
        f"{'Balance Due:':<28} {f'₹{inv.balance_amount_paise / 100:.2f}':>13}",
        sep,
        " THANK YOU FOR VISITING! ".center(42),
        " HAVE A PLEASANT DAY ".center(42)
    ])

    return {"receipt_text": "\n".join(lines)}


def _get_tax_rate_setting(db: Session, name: str, default: float) -> float:
    row = db.query(TaxConfiguration).filter(
        TaxConfiguration.name == name,
        TaxConfiguration.is_active == True
    ).first()
    return float(row.rate_percent) if row else float(default)


def _upsert_tax_rate_setting(db: Session, name: str, rate: float) -> None:
    row = db.query(TaxConfiguration).filter(TaxConfiguration.name == name).first()
    if row:
        row.rate_percent = float(rate)
        row.is_active = True
    else:
        db.add(TaxConfiguration(
            name=name,
            rate_percent=float(rate),
            tax_type="gst",
            is_inclusive=False,
            is_active=True
        ))


def _build_gst_settings_response(db: Session) -> GstSettingsResponse:
    default_rest = float(settings.RESTAURANT_CGST_RATE + settings.RESTAURANT_SGST_RATE)
    restaurant_gst = _get_tax_rate_setting(db, "RESTAURANT_GST", default_rest)
    hotel_gst = _get_tax_rate_setting(db, "HOTEL_ROOM_GST", float(settings.HOTEL_ROOM_GST_RATE))

    menu_items = db.query(MenuItem.tax_rate_percent).all()
    menu_gst_rates = sorted({float(r[0]) for r in menu_items if r[0] is not None})
    room_categories = db.query(RoomCategory).order_by(RoomCategory.base_price_paise).all()

    return GstSettingsResponse(
        restaurant_gst_rate=restaurant_gst,
        hotel_room_gst_rate=hotel_gst,
        menu_items_count=len(menu_items),
        menu_gst_rates=menu_gst_rates,
        room_categories=room_categories
    )


@router.get("/gst-settings", response_model=GstSettingsResponse, dependencies=[Depends(RequireRoles(["admin"]))])
def get_gst_settings(db: Session = Depends(get_db)):
    return _build_gst_settings_response(db)


@router.put("/gst-settings", response_model=GstSettingsResponse, dependencies=[Depends(RequireRoles(["admin"]))])
def update_gst_settings(payload: GstSettingsUpdate, db: Session = Depends(get_db)):
    if payload.restaurant_gst_rate is not None:
        _upsert_tax_rate_setting(db, "RESTAURANT_GST", payload.restaurant_gst_rate)
        if payload.apply_to_all_menu_items:
            db.query(MenuItem).update({MenuItem.tax_rate_percent: float(payload.restaurant_gst_rate)})

    if payload.hotel_room_gst_rate is not None:
        _upsert_tax_rate_setting(db, "HOTEL_ROOM_GST", payload.hotel_room_gst_rate)
        if payload.apply_to_all_room_categories:
            db.query(RoomCategory).update({RoomCategory.tax_rate_percent: float(payload.hotel_room_gst_rate)})

    if payload.room_category_rates:
        for cat_update in payload.room_category_rates:
            cat = db.query(RoomCategory).filter(RoomCategory.id == cat_update.id).first()
            if not cat:
                raise HTTPException(status_code=404, detail=f"Room category {cat_update.id} not found")
            cat.tax_rate_percent = float(cat_update.tax_rate_percent)

    db.commit()
    return _build_gst_settings_response(db)
