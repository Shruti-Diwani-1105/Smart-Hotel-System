from sqlalchemy import Column, String, BigInteger, DateTime, ForeignKey, Text
from sqlalchemy.orm import relationship
from backend.app.database.session import Base
from backend.app.models.base import BaseModelMixin

class Expense(Base, BaseModelMixin):
    __tablename__ = "expenses"

    category = Column(String(50), nullable=False)  # electricity, water, salary, maintenance, equipment, ingredients, marketing, other
    title = Column(String(200), nullable=False)
    description = Column(Text, nullable=True)
    amount_paise = Column(BigInteger, nullable=False)
    payment_method = Column(String(50), default="cash", nullable=False)  # cash, upi, bank_transfer
    receipt_attachment_url = Column(String(500), nullable=True)
    expense_date = Column(DateTime, nullable=False)
    recorded_by_id = Column(String(36), ForeignKey("users.id"), nullable=False)

    recorded_by = relationship("User", foreign_keys=[recorded_by_id])
