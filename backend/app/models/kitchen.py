from sqlalchemy import Column, String, Boolean, DateTime, ForeignKey, Text
from sqlalchemy.orm import relationship
from backend.app.database.session import Base
from backend.app.models.base import BaseModelMixin

class KitchenStation(Base, BaseModelMixin):
    __tablename__ = "kitchen_stations"

    name = Column(String(100), unique=True, nullable=False)  # Main Kitchen, Beverage Counter, Bakery, Dessert Counter
    code = Column(String(30), unique=True, nullable=False)
    description = Column(String(255), nullable=True)
    printer_name = Column(String(100), nullable=True)
    is_active = Column(Boolean, default=True, nullable=False)

    menu_items = relationship("MenuItem", back_populates="kitchen_station")
    kitchen_order_items = relationship("KitchenOrderItem", back_populates="kitchen_station")

class KitchenOrderItem(Base, BaseModelMixin):
    __tablename__ = "kitchen_order_items"

    order_item_id = Column(String(36), ForeignKey("order_items.id"), nullable=False, index=True)
    kitchen_station_id = Column(String(36), ForeignKey("kitchen_stations.id"), nullable=False, index=True)
    chef_id = Column(String(36), ForeignKey("users.id"), nullable=True)
    status = Column(String(30), default="new", nullable=False)  # new, accepted, preparing, ready
    
    accepted_at = Column(DateTime, nullable=True)
    ready_at = Column(DateTime, nullable=True)
    chef_notes = Column(Text, nullable=True)

    order_item = relationship("OrderItem", back_populates="kitchen_order_items")
    kitchen_station = relationship("KitchenStation", back_populates="kitchen_order_items")
    chef = relationship("User", foreign_keys=[chef_id])
