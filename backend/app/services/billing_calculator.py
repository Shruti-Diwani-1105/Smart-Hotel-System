import math
from datetime import datetime, timezone
from decimal import Decimal, ROUND_HALF_UP
from typing import Dict, Any, List
from sqlalchemy.orm import Session
from backend.app.config import settings
from backend.app.models.hotel import RoomBooking, RoomCharge
from backend.app.models.restaurant import Order, OrderItem
from backend.app.models.billing import Invoice, InvoiceItem, Payment

def round_paise(val: Decimal) -> int:
    """Safely round decimal to nearest integer paise."""
    return int(val.quantize(Decimal("1"), rounding=ROUND_HALF_UP))

class BillingCalculatorService:
    @staticmethod
    def calculate_room_stay_charges(booking: RoomBooking) -> List[Dict[str, Any]]:
        """Calculate room rent based on actual or expected days stayed."""
        now = datetime.now(timezone.utc).replace(tzinfo=None)
        check_out_time = (booking.actual_check_out_time or now).replace(tzinfo=None) if hasattr(booking.actual_check_out_time or now, 'replace') else now
        check_in_time = booking.check_in_time.replace(tzinfo=None) if hasattr(booking.check_in_time, 'replace') else booking.check_in_time
        
        # Calculate duration in days (minimum 1 day)
        delta = check_out_time - check_in_time
        days = max(1, math.ceil(delta.total_seconds() / 86400.0))
        
        daily_rate_paise = booking.daily_rate_paise
        tax_rate = booking.room.category.tax_rate_percent if booking.room and booking.room.category else settings.HOTEL_ROOM_GST_RATE
        
        stay_items = []
        subtotal = daily_rate_paise * days
        tax_calc = Decimal(subtotal) * Decimal(tax_rate) / Decimal(100)
        tax_paise = round_paise(tax_calc)
        
        stay_items.append({
            "source_type": "room_rent",
            "source_id": booking.id,
            "description": f"Room {booking.room.room_number if booking.room else ''} Rent ({days} Night{'s' if days > 1 else ''})",
            "quantity": float(days),
            "unit_price_paise": daily_rate_paise,
            "tax_rate_percent": float(tax_rate),
            "tax_paise": tax_paise,
            "total_paise": subtotal + tax_paise
        })
        return stay_items

    @staticmethod
    def compile_folio_preview(db: Session, booking_id: str) -> Dict[str, Any]:
        """Aggregate all room charges, room service food orders, and advance payments for a room booking."""
        booking = db.query(RoomBooking).filter(RoomBooking.id == booking_id).first()
        if not booking:
            raise ValueError("Room booking not found")

        billable_items: List[Dict[str, Any]] = []

        # 1. Room Stay Rent
        room_rent_items = BillingCalculatorService.calculate_room_stay_charges(booking)
        billable_items.extend(room_rent_items)

        # 2. Incidental Room Charges (Laundry, Extra bed, Minibar, etc.)
        room_charges = db.query(RoomCharge).filter(RoomCharge.booking_id == booking_id).all()
        for rc in room_charges:
            billable_items.append({
                "source_type": "room_charge",
                "source_id": rc.id,
                "description": f"{rc.charge_type.replace('_', ' ').title()}: {rc.description}",
                "quantity": 1.0,
                "unit_price_paise": rc.amount_paise,
                "tax_rate_percent": 0.0,
                "tax_paise": rc.tax_paise,
                "total_paise": rc.total_paise
            })

        # 3. Linked Room Service Orders
        orders = db.query(Order).filter(
            Order.room_booking_id == booking_id,
            Order.status.in_(["new", "accepted", "preparing", "ready", "served", "completed"])
        ).all()

        for ord_obj in orders:
            for item in ord_obj.items:
                billable_items.append({
                    "source_type": "food_order",
                    "source_id": item.id,
                    "description": f"Food ({ord_obj.order_number}): {item.menu_item.name if item.menu_item else 'Item'} x {item.quantity}",
                    "quantity": float(item.quantity),
                    "unit_price_paise": item.unit_price_paise,
                    "tax_rate_percent": float(item.tax_rate_percent),
                    "tax_paise": item.tax_paise,
                    "total_paise": item.total_paise
                })

        # Totals computation
        subtotal_paise = sum(int(item["unit_price_paise"] * item["quantity"]) for item in billable_items)
        food_total_paise = sum(item["total_paise"] for item in billable_items if item["source_type"] == "food_order")
        room_total_paise = sum(item["total_paise"] for item in billable_items if item["source_type"] in ["room_rent", "room_charge"])
        total_tax_paise = sum(item["tax_paise"] for item in billable_items)
        gross_total_paise = subtotal_paise + total_tax_paise

        cgst_paise = total_tax_paise // 2
        sgst_paise = total_tax_paise - cgst_paise

        advance_paid_paise = booking.advance_paid_paise
        net_payable_paise = max(0, gross_total_paise - advance_paid_paise)

        return {
            "reference_type": "room_booking",
            "reference_id": booking.id,
            "customer_id": booking.customer_id,
            "customer_name": booking.customer.name if booking.customer else "Guest",
            "customer_phone": booking.customer.phone if booking.customer else "",
            "room_id": booking.room_id,
            "room_number": booking.room.room_number if booking.room else "",
            "table_id": None,
            "table_number": None,
            "items": billable_items,
            "subtotal_paise": subtotal_paise,
            "food_total_paise": food_total_paise,
            "room_total_paise": room_total_paise,
            "cgst_paise": cgst_paise,
            "sgst_paise": sgst_paise,
            "total_tax_paise": total_tax_paise,
            "gross_total_paise": gross_total_paise,
            "advance_paid_paise": advance_paid_paise,
            "net_payable_paise": net_payable_paise
        }

    @staticmethod
    def compile_order_preview(db: Session, order_id: str) -> Dict[str, Any]:
        """Compile bill preview for a single restaurant order (Dine-in / Takeaway)."""
        order = db.query(Order).filter(Order.id == order_id).first()
        if not order:
            raise ValueError("Order not found")

        billable_items: List[Dict[str, Any]] = []
        for item in order.items:
            billable_items.append({
                "source_type": "food_order",
                "source_id": item.id,
                "description": f"{item.menu_item.name if item.menu_item else 'Item'} x {item.quantity}",
                "quantity": float(item.quantity),
                "unit_price_paise": item.unit_price_paise,
                "tax_rate_percent": float(item.tax_rate_percent),
                "tax_paise": item.tax_paise,
                "total_paise": item.total_paise
            })

        subtotal_paise = sum(int(item["unit_price_paise"] * item["quantity"]) for item in billable_items)
        total_tax_paise = sum(item["tax_paise"] for item in billable_items)
        gross_total_paise = subtotal_paise + total_tax_paise
        cgst_paise = total_tax_paise // 2
        sgst_paise = total_tax_paise - cgst_paise

        return {
            "reference_type": "order",
            "reference_id": order.id,
            "customer_id": order.customer_id,
            "customer_name": order.customer.name if order.customer else "Walk-in Guest",
            "customer_phone": order.customer.phone if order.customer else "",
            "room_id": None,
            "room_number": None,
            "table_id": order.table_id,
            "table_number": order.table.table_number if order.table else None,
            "items": billable_items,
            "subtotal_paise": subtotal_paise,
            "food_total_paise": gross_total_paise,
            "room_total_paise": 0,
            "cgst_paise": cgst_paise,
            "sgst_paise": sgst_paise,
            "total_tax_paise": total_tax_paise,
            "gross_total_paise": gross_total_paise,
            "advance_paid_paise": 0,
            "net_payable_paise": gross_total_paise
        }
