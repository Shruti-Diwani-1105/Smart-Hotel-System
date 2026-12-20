from sqlalchemy import Column, String, Integer, BigInteger, Float, DateTime, ForeignKey, Text, JSON
from sqlalchemy.orm import relationship
from backend.app.database.session import Base
from backend.app.models.base import BaseModelMixin

class Customer(Base, BaseModelMixin):
    __tablename__ = "customers"

    name = Column(String(150), nullable=False)
    phone = Column(String(30), nullable=False, index=True)
    email = Column(String(255), nullable=True)
    address = Column(Text, nullable=True)
    id_proof_type = Column(String(50), nullable=True)  # Passport, Aadhaar, Driving License, Voter ID
    id_proof_number = Column(String(100), nullable=True)
    gstin = Column(String(20), nullable=True)
    customer_type = Column(String(50), default="regular")  # regular, corporate, vip
    outstanding_balance_paise = Column(BigInteger, default=0, nullable=False)

    bookings = relationship("RoomBooking", back_populates="customer")
    orders = relationship("Order", back_populates="customer")
    invoices = relationship("Invoice", back_populates="customer")
    payments = relationship("Payment", back_populates="customer")

class RoomCategory(Base, BaseModelMixin):
    __tablename__ = "room_categories"

    name = Column(String(100), unique=True, nullable=False)  # Standard, Deluxe, Premium, Family, Suite
    code = Column(String(20), unique=True, nullable=False)
    description = Column(Text, nullable=True)
    base_price_paise = Column(BigInteger, nullable=False)  # Stored in integer paise (e.g. 250000 = ₹2500.00)
    tax_rate_percent = Column(Float, default=5.0, nullable=False)
    max_adults = Column(Integer, default=2, nullable=False)
    max_children = Column(Integer, default=1, nullable=False)
    facilities = Column(JSON, default=list)  # ["Wi-Fi", "AC", "Smart TV", "Mini Fridge"]

    rooms = relationship("Room", back_populates="category")

class Room(Base, BaseModelMixin):
    __tablename__ = "rooms"

    room_number = Column(String(20), unique=True, nullable=False, index=True)
    floor = Column(Integer, default=1, nullable=False)
    category_id = Column(String(36), ForeignKey("room_categories.id"), nullable=False)
    status = Column(String(30), default="available", nullable=False)  # available, reserved, occupied, cleaning, maintenance
    notes = Column(Text, nullable=True)
    amenities = Column(JSON, default=list)

    category = relationship("RoomCategory", back_populates="rooms")
    bookings = relationship("RoomBooking", back_populates="room")

class RoomBooking(Base, BaseModelMixin):
    __tablename__ = "room_bookings"

    booking_code = Column(String(30), unique=True, nullable=False, index=True)
    customer_id = Column(String(36), ForeignKey("customers.id"), nullable=False)
    room_id = Column(String(36), ForeignKey("rooms.id"), nullable=False)
    check_in_time = Column(DateTime, nullable=False)
    expected_check_out_time = Column(DateTime, nullable=False)
    actual_check_out_time = Column(DateTime, nullable=True)
    adults_count = Column(Integer, default=1, nullable=False)
    children_count = Column(Integer, default=0, nullable=False)
    male_count = Column(Integer, default=0, nullable=False)
    female_count = Column(Integer, default=0, nullable=False)
    daily_rate_paise = Column(BigInteger, nullable=False)
    advance_paid_paise = Column(BigInteger, default=0, nullable=False)
    status = Column(String(30), default="active", nullable=False)  # active, checked_out, cancelled
    special_requests = Column(Text, nullable=True)

    customer = relationship("Customer", back_populates="bookings")
    room = relationship("Room", back_populates="bookings")
    charges = relationship("RoomCharge", back_populates="booking", cascade="all, delete-orphan")
    orders = relationship("Order", back_populates="room_booking")
    invoices = relationship("Invoice", back_populates="room_booking")

class RoomCharge(Base, BaseModelMixin):
    __tablename__ = "room_charges"

    booking_id = Column(String(36), ForeignKey("room_bookings.id"), nullable=False, index=True)
    charge_type = Column(String(50), nullable=False)  # room_rent, extra_bed, additional_guest, late_checkout, early_checkin, laundry, minibar, other
    description = Column(String(255), nullable=False)
    amount_paise = Column(BigInteger, nullable=False)
    tax_paise = Column(BigInteger, default=0, nullable=False)
    total_paise = Column(BigInteger, nullable=False)
    reference_id = Column(String(100), nullable=True)

    booking = relationship("RoomBooking", back_populates="charges")
