from sqlalchemy import Column, String, BigInteger, Float, DateTime, ForeignKey, Text
from sqlalchemy.orm import relationship
from backend.app.database.session import Base
from backend.app.models.base import BaseModelMixin

class Ingredient(Base, BaseModelMixin):
    __tablename__ = "ingredients"

    name = Column(String(100), unique=True, nullable=False, index=True)
    unit = Column(String(20), nullable=False)  # kg, ltr, g, ml, pcs
    current_stock_quantity = Column(Float, default=0.0, nullable=False)
    reorder_level = Column(Float, default=5.0, nullable=False)
    cost_per_unit_paise = Column(BigInteger, default=0, nullable=False)

    stock_movements = relationship("StockMovement", back_populates="ingredient")

class Supplier(Base, BaseModelMixin):
    __tablename__ = "suppliers"

    name = Column(String(150), nullable=False)
    contact_person = Column(String(100), nullable=True)
    phone = Column(String(30), nullable=False)
    email = Column(String(255), nullable=True)
    address = Column(Text, nullable=True)
    gstin = Column(String(20), nullable=True)

    purchases = relationship("Purchase", back_populates="supplier")

class Purchase(Base, BaseModelMixin):
    __tablename__ = "purchases"

    supplier_id = Column(String(36), ForeignKey("suppliers.id"), nullable=False)
    invoice_number = Column(String(100), nullable=False)
    purchase_date = Column(DateTime, nullable=False)
    total_amount_paise = Column(BigInteger, nullable=False)
    payment_status = Column(String(30), default="paid", nullable=False)  # paid, pending

    supplier = relationship("Supplier", back_populates="purchases")

class StockMovement(Base, BaseModelMixin):
    __tablename__ = "stock_movements"

    ingredient_id = Column(String(36), ForeignKey("ingredients.id"), nullable=False, index=True)
    movement_type = Column(String(50), nullable=False)  # purchase_in, order_depletion, wastage_out, manual_adjustment
    quantity = Column(Float, nullable=False)  # positive for stock in, negative for stock out
    reference_id = Column(String(100), nullable=True)  # order_id or purchase_id
    notes = Column(Text, nullable=True)

    ingredient = relationship("Ingredient", back_populates="stock_movements")
