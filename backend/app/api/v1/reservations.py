import uuid
from datetime import datetime, timezone
from typing import List, Optional
from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session
from backend.app.database.session import get_db
from backend.app.models.hotel import Room, RoomBooking, RoomCharge, Customer
from backend.app.models.billing import Payment
from backend.app.schemas.hotel import CheckInRequest, CustomerResponse, RoomBookingResponse, RoomChargeCreate
from backend.app.api.deps import get_current_user, RequireRoles
from backend.app.models.user import User

router = APIRouter(prefix="/reservations", tags=["Reservations & Front Desk"])

def generate_booking_code() -> str:
    return f"BK-{datetime.now().strftime('%y%m%d')}-{uuid.uuid4().hex[:4].upper()}"

@router.get("/active", response_model=List[RoomBookingResponse])
def get_active_bookings(db: Session = Depends(get_db)):
    bookings = db.query(RoomBooking).filter(RoomBooking.status == "active").all()
    return bookings

@router.get("/customers", response_model=List[CustomerResponse], dependencies=[Depends(RequireRoles(["admin"]))])
def list_customers(db: Session = Depends(get_db)):
    return db.query(Customer).order_by(Customer.name.asc()).all()

@router.get("/{booking_id}", response_model=RoomBookingResponse)
def get_booking(booking_id: str, db: Session = Depends(get_db)):
    booking = db.query(RoomBooking).filter(RoomBooking.id == booking_id).first()
    if not booking:
        raise HTTPException(status_code=404, detail="Booking not found")
    return booking

@router.post("/check-in", response_model=RoomBookingResponse, dependencies=[Depends(RequireRoles(["receptionist", "admin"]))])
def check_in_guest(
    payload: CheckInRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    # Verify room is available
    room = db.query(Room).filter(Room.id == payload.room_id).first()
    if not room:
        raise HTTPException(status_code=404, detail="Room not found")
    if room.status != "available":
        raise HTTPException(status_code=400, detail=f"Room {room.room_number} is not available (Status: {room.status})")

    # Find or create customer
    customer = db.query(Customer).filter(Customer.phone == payload.customer_phone).first()
    if not customer:
        customer = Customer(
            name=payload.customer_name,
            phone=payload.customer_phone,
            email=payload.customer_email,
            id_proof_type=payload.customer_id_proof_type,
            id_proof_number=payload.customer_id_proof_number
        )
        db.add(customer)
        db.flush()
    else:
        customer.name = payload.customer_name
        if payload.customer_email:
            customer.email = payload.customer_email
        if payload.customer_id_proof_type:
            customer.id_proof_type = payload.customer_id_proof_type
        if payload.customer_id_proof_number:
            customer.id_proof_number = payload.customer_id_proof_number

    daily_rate = room.category.base_price_paise if room.category else 250000

    booking = RoomBooking(
        booking_code=generate_booking_code(),
        customer_id=customer.id,
        room_id=room.id,
        check_in_time=datetime.now(timezone.utc),
        expected_check_out_time=payload.expected_check_out_time,
        adults_count=payload.adults_count,
        children_count=payload.children_count,
        male_count=payload.male_count,
        female_count=payload.female_count,
        daily_rate_paise=daily_rate,
        advance_paid_paise=payload.advance_paid_paise,
        status="active",
        special_requests=payload.special_requests
    )
    db.add(booking)
    db.flush()

    # Update room status to occupied
    room.status = "occupied"

    # If advance payment was made, record in payments ledger
    if payload.advance_paid_paise > 0:
        advance_payment = Payment(
            customer_id=customer.id,
            payment_type="advance",
            payment_method=payload.advance_payment_method or "cash",
            amount_paise=payload.advance_paid_paise,
            transaction_reference=payload.advance_payment_reference or f"Advance for {booking.booking_code}",
            notes=f"Advance payment received at check-in for room {room.room_number}",
            received_by_user_id=current_user.id,
            payment_time=datetime.now(timezone.utc)
        )
        db.add(advance_payment)

    db.commit()
    db.refresh(booking)
    return booking

@router.post("/{booking_id}/charges", dependencies=[Depends(RequireRoles(["receptionist", "cashier", "admin"]))])
def add_room_charge(
    booking_id: str,
    payload: RoomChargeCreate,
    db: Session = Depends(get_db)
):
    booking = db.query(RoomBooking).filter(RoomBooking.id == booking_id, RoomBooking.status == "active").first()
    if not booking:
        raise HTTPException(status_code=404, detail="Active booking not found")

    total_paise = payload.amount_paise + payload.tax_paise
    charge = RoomCharge(
        booking_id=booking.id,
        charge_type=payload.charge_type,
        description=payload.description,
        amount_paise=payload.amount_paise,
        tax_paise=payload.tax_paise,
        total_paise=total_paise
    )
    db.add(charge)
    db.commit()
    db.refresh(charge)
    return {"message": "Charge added to room folio", "charge_id": charge.id, "total_paise": total_paise}

@router.post("/{booking_id}/transfer", dependencies=[Depends(RequireRoles(["receptionist", "admin"]))])
def transfer_room(
    booking_id: str,
    new_room_id: str,
    db: Session = Depends(get_db)
):
    booking = db.query(RoomBooking).filter(RoomBooking.id == booking_id, RoomBooking.status == "active").first()
    if not booking:
        raise HTTPException(status_code=404, detail="Active booking not found")

    new_room = db.query(Room).filter(Room.id == new_room_id).first()
    if not new_room or new_room.status != "available":
        raise HTTPException(status_code=400, detail="Target room is not available")

    old_room = booking.room
    if old_room:
        old_room.status = "cleaning"  # Old room needs cleaning

    new_room.status = "occupied"
    booking.room_id = new_room.id
    if new_room.category:
        booking.daily_rate_paise = new_room.category.base_price_paise

    db.commit()
    db.refresh(booking)
    return {"message": f"Guest transferred from Room {old_room.room_number if old_room else ''} to Room {new_room.room_number}"}
