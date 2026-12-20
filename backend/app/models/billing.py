from sqlalchemy import Column, String, BigInteger, Float, Boolean, DateTime, ForeignKey, Text, JSON
from sqlalchemy.orm import relationship
from backend.app.database.session import Base
from backend.app.models.base import BaseModelMixin

class TaxConfiguration(Base, BaseModelMixin):
    __tablename__ = "tax_configurations"

    name = Column(String(50), unique=True, nullable=False)  # CGST, SGST, IGST, Service Charge
    rate_percent = Column(Float, nullable=False)
    tax_type = Column(String(30), default="gst")  # gst, vat, service_charge
    is_inclusive = Column(Boolean, default=False, nullable=False)
    is_active = Column(Boolean, default=True, nullable=False)

class Invoice(Base, BaseModelMixin):
    __tablename__ = "invoices"

    invoice_number = Column(String(30), unique=True, nullable=False, index=True)
    customer_id = Column(String(36), ForeignKey("customers.id"), nullable=False)
    room_booking_id = Column(String(36), ForeignKey("room_bookings.id"), nullable=True, index=True)
    order_id = Column(String(36), ForeignKey("orders.id"), nullable=True, index=True)

    subtotal_paise = Column(BigInteger, default=0, nullable=False)
    discount_paise = Column(BigInteger, default=0, nullable=False)
    discount_reason = Column(String(255), nullable=True)
    tax_paise = Column(BigInteger, default=0, nullable=False)
    cgst_paise = Column(BigInteger, default=0, nullable=False)
    sgst_paise = Column(BigInteger, default=0, nullable=False)
    total_paise = Column(BigInteger, default=0, nullable=False)
    round_off_paise = Column(BigInteger, default=0, nullable=False)
    advance_adjusted_paise = Column(BigInteger, default=0, nullable=False)
    net_payable_paise = Column(BigInteger, default=0, nullable=False)
    paid_amount_paise = Column(BigInteger, default=0, nullable=False)
    balance_amount_paise = Column(BigInteger, default=0, nullable=False)

    payment_status = Column(String(30), default="pending", nullable=False)  # pending, partial, paid, refunded
    is_immutable = Column(Boolean, default=True, nullable=False)
    notes = Column(Text, nullable=True)
    created_by_user_id = Column(String(36), ForeignKey("users.id"), nullable=False)

    customer = relationship("Customer", back_populates="invoices")
    room_booking = relationship("RoomBooking", back_populates="invoices")
    created_by = relationship("User", foreign_keys=[created_by_user_id], back_populates="invoices_created")
    items = relationship("InvoiceItem", back_populates="invoice", cascade="all, delete-orphan")
    payments = relationship("Payment", back_populates="invoice")

class InvoiceItem(Base, BaseModelMixin):
    __tablename__ = "invoice_items"

    invoice_id = Column(String(36), ForeignKey("invoices.id"), nullable=False, index=True)
    source_type = Column(String(50), nullable=False)  # food_order, room_rent, room_charge, service
    source_id = Column(String(36), nullable=True)
    description = Column(String(255), nullable=False)
    quantity = Column(Float, default=1.0, nullable=False)
    unit_price_paise = Column(BigInteger, nullable=False)
    tax_rate_percent = Column(Float, default=0.0, nullable=False)
    tax_paise = Column(BigInteger, default=0, nullable=False)
    total_paise = Column(BigInteger, nullable=False)

    invoice = relationship("Invoice", back_populates="items")

class Payment(Base, BaseModelMixin):
    __tablename__ = "payments"

    invoice_id = Column(String(36), ForeignKey("invoices.id"), nullable=True, index=True)
    customer_id = Column(String(36), ForeignKey("customers.id"), nullable=False)
    payment_type = Column(String(50), default="settlement", nullable=False)  # advance, settlement, partial
    payment_method = Column(String(50), nullable=False)  # cash, upi, card_debit, card_credit, bank_transfer
    amount_paise = Column(BigInteger, nullable=False)
    transaction_reference = Column(String(100), nullable=True)
    notes = Column(Text, nullable=True)
    received_by_user_id = Column(String(36), ForeignKey("users.id"), nullable=False)
    payment_time = Column(DateTime, nullable=False)

    invoice = relationship("Invoice", back_populates="payments")
    customer = relationship("Customer", back_populates="payments")
    received_by = relationship("User", foreign_keys=[received_by_user_id], back_populates="payments_received")
