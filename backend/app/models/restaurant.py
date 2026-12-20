from sqlalchemy import Column, String, Integer, BigInteger, Float, Boolean, DateTime, ForeignKey, Text, JSON, UniqueConstraint
from sqlalchemy.orm import relationship
from backend.app.database.session import Base
from backend.app.models.base import BaseModelMixin

class Table(Base, BaseModelMixin):
    __tablename__ = "tables"

    table_number = Column(String(20), unique=True, nullable=False, index=True)
    seating_capacity = Column(Integer, default=4, nullable=False)
    category = Column(String(50), default="indoor", nullable=False)  # indoor, outdoor, rooftop, vip
    status = Column(String(30), default="available", nullable=False)  # available, occupied, reserved, waiting_bill
    assigned_waiter_id = Column(String(36), ForeignKey("users.id"), nullable=True)

    orders = relationship("Order", back_populates="table")

class FoodCategory(Base, BaseModelMixin):
    __tablename__ = "food_categories"

    name = Column(String(100), unique=True, nullable=False)
    display_order = Column(Integer, default=0, nullable=False)
    icon = Column(String(50), nullable=True)
    is_active = Column(Boolean, default=True, nullable=False)

    menu_items = relationship("MenuItem", back_populates="category")

class MenuItem(Base, BaseModelMixin):
    __tablename__ = "menu_items"

    category_id = Column(String(36), ForeignKey("food_categories.id"), nullable=False)
    kitchen_station_id = Column(String(36), ForeignKey("kitchen_stations.id"), nullable=False)
    name = Column(String(150), nullable=False, index=True)
    code = Column(String(30), unique=True, nullable=False)
    description = Column(Text, nullable=True)
    base_price_paise = Column(BigInteger, nullable=False)
    tax_rate_percent = Column(Float, default=5.0, nullable=False)  # Standard 5% restaurant GST
    is_veg = Column(Boolean, default=True, nullable=False)
    image_url = Column(String(500), nullable=True)
    is_available = Column(Boolean, default=True, nullable=False)

    category = relationship("FoodCategory", back_populates="menu_items")
    kitchen_station = relationship("KitchenStation", back_populates="menu_items")
    variants = relationship("MenuVariant", back_populates="menu_item", cascade="all, delete-orphan")
    order_items = relationship("OrderItem", back_populates="menu_item")
    disease_rules = relationship("DiseaseMenuRule", back_populates="menu_item", cascade="all, delete-orphan")

class MenuVariant(Base, BaseModelMixin):
    __tablename__ = "menu_variants"

    menu_item_id = Column(String(36), ForeignKey("menu_items.id"), nullable=False)
    variant_name = Column(String(50), nullable=False)  # Half, Full, Regular, Large, etc.
    price_paise = Column(BigInteger, nullable=False)

    menu_item = relationship("MenuItem", back_populates="variants")

class Order(Base, BaseModelMixin):
    __tablename__ = "orders"

    order_number = Column(String(30), unique=True, nullable=False, index=True)
    order_type = Column(String(30), nullable=False)  # dine_in, takeaway, room_service, online
    table_id = Column(String(36), ForeignKey("tables.id"), nullable=True)
    room_booking_id = Column(String(36), ForeignKey("room_bookings.id"), nullable=True, index=True)
    waiter_id = Column(String(36), ForeignKey("users.id"), nullable=False)
    customer_id = Column(String(36), ForeignKey("customers.id"), nullable=True)
    
    status = Column(String(30), default="new", nullable=False)  # new, accepted, preparing, ready, served, completed, cancelled
    special_instructions = Column(Text, nullable=True)
    cancellation_reason = Column(Text, nullable=True)
    idempotency_key = Column(String(100), unique=True, nullable=True, index=True)
    bill_requested = Column(Boolean, default=False, nullable=False)
    bill_requested_at = Column(DateTime, nullable=True)
    bill_requested_by_id = Column(String(36), ForeignKey("users.id"), nullable=True)

    subtotal_paise = Column(BigInteger, default=0, nullable=False)
    tax_paise = Column(BigInteger, default=0, nullable=False)
    total_paise = Column(BigInteger, default=0, nullable=False)

    table = relationship("Table", back_populates="orders")
    room_booking = relationship("RoomBooking", back_populates="orders")
    waiter = relationship("User", foreign_keys=[waiter_id], back_populates="orders_taken")
    bill_requested_by = relationship("User", foreign_keys=[bill_requested_by_id])
    customer = relationship("Customer", back_populates="orders")
    items = relationship("OrderItem", back_populates="order", cascade="all, delete-orphan")

class OrderItem(Base, BaseModelMixin):
    __tablename__ = "order_items"

    order_id = Column(String(36), ForeignKey("orders.id"), nullable=False, index=True)
    menu_item_id = Column(String(36), ForeignKey("menu_items.id"), nullable=False)
    menu_variant_id = Column(String(36), ForeignKey("menu_variants.id"), nullable=True)
    
    quantity = Column(Integer, default=1, nullable=False)
    unit_price_paise = Column(BigInteger, nullable=False)
    tax_rate_percent = Column(Float, default=5.0, nullable=False)
    subtotal_paise = Column(BigInteger, nullable=False)
    tax_paise = Column(BigInteger, default=0, nullable=False)
    total_paise = Column(BigInteger, nullable=False)
    cooking_notes = Column(String(255), nullable=True)
    item_status = Column(String(30), default="new", nullable=False)  # new, accepted, preparing, ready, served, cancelled

    order = relationship("Order", back_populates="items")
    menu_item = relationship("MenuItem", back_populates="order_items")
    kitchen_order_items = relationship("KitchenOrderItem", back_populates="order_item", cascade="all, delete-orphan")


class Disease(Base, BaseModelMixin):
    __tablename__ = "diseases"

    name = Column(String(120), unique=True, nullable=False, index=True)
    severity_level = Column(String(30), default="moderate", nullable=False)
    description = Column(Text, nullable=True)
    avoid_ingredients = Column(Text, nullable=True)
    recommended_notes = Column(Text, nullable=True)
    is_active = Column(Boolean, default=True, nullable=False)

    menu_rules = relationship(
        "DiseaseMenuRule",
        back_populates="disease",
        cascade="all, delete-orphan",
    )


class DiseaseMenuRule(Base, BaseModelMixin):
    __tablename__ = "disease_menu_rules"
    __table_args__ = (
        UniqueConstraint("disease_id", "menu_item_id", name="uq_disease_menu_item"),
    )

    disease_id = Column(String(36), ForeignKey("diseases.id", ondelete="CASCADE"), nullable=False, index=True)
    menu_item_id = Column(String(36), ForeignKey("menu_items.id", ondelete="CASCADE"), nullable=False, index=True)
    rule_type = Column(String(20), nullable=False)  # recommended, restricted
    notes = Column(String(255), nullable=True)

    disease = relationship("Disease", back_populates="menu_rules")
    menu_item = relationship("MenuItem", back_populates="disease_rules")
