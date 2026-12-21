from sqlalchemy import Column, String, Boolean, ForeignKey, Text, JSON, DateTime, Integer
from sqlalchemy.orm import relationship
from backend.app.database.session import Base
from backend.app.models.base import BaseModelMixin

class Role(Base, BaseModelMixin):
    __tablename__ = "roles"

    name = Column(String(50), unique=True, nullable=False, index=True)
    description = Column(String(255), nullable=True)
    permissions = Column(JSON, default=list, nullable=False)  # List of string permission codes

    users = relationship("User", back_populates="role")

class User(Base, BaseModelMixin):
    __tablename__ = "users"

    username = Column(String(100), unique=True, nullable=False, index=True)
    email = Column(String(255), unique=True, nullable=False, index=True)
    hashed_password = Column(String(255), nullable=False)
    full_name = Column(String(150), nullable=False)
    phone = Column(String(25), nullable=True)
    is_active = Column(Boolean, default=True, nullable=False)
    
    role_id = Column(String(36), ForeignKey("roles.id"), nullable=False)
    role = relationship("Role", back_populates="users")

    # Relationships
    orders_taken = relationship("Order", foreign_keys="Order.waiter_id", back_populates="waiter")
    invoices_created = relationship("Invoice", foreign_keys="Invoice.created_by_user_id", back_populates="created_by")
    payments_received = relationship("Payment", foreign_keys="Payment.received_by_user_id", back_populates="received_by")
    password_reset_tokens = relationship("PasswordResetToken", back_populates="user", cascade="all, delete-orphan")


class PasswordResetToken(Base, BaseModelMixin):
    __tablename__ = "password_reset_tokens"

    user_id = Column(String(36), ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    code_hash = Column(String(255), nullable=False)
    expires_at = Column(DateTime, nullable=False)
    used_at = Column(DateTime, nullable=True)
    attempts = Column(Integer, default=0, nullable=False)

    user = relationship("User", back_populates="password_reset_tokens")
