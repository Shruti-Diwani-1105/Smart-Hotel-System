import re
from typing import Optional
from pydantic import BaseModel, field_validator

ALLOWED_REGISTER_ROLES = ("receptionist", "cashier", "waiter", "chef")

class Token(BaseModel):
    access_token: str
    refresh_token: str
    token_type: str = "bearer"
    role: str
    user_id: str
    username: str
    full_name: str

class TokenRefreshRequest(BaseModel):
    refresh_token: str

class LoginRequest(BaseModel):
    username_or_email: str
    password: str

class UserCreate(BaseModel):
    username: str
    email: str
    password: str
    full_name: str
    phone: Optional[str] = None
    role_name: str  # admin, receptionist, cashier, waiter, chef

class RegisterRequest(BaseModel):
    full_name: str
    username: str
    email: str
    password: str
    phone: Optional[str] = None
    role_name: str = "receptionist"

    @field_validator("full_name")
    @classmethod
    def validate_full_name(cls, v: str) -> str:
        cleaned = v.strip()
        if len(cleaned) < 2:
            raise ValueError("Full name must be at least 2 characters long")
        return cleaned

    @field_validator("username")
    @classmethod
    def validate_username(cls, v: str) -> str:
        cleaned = v.strip()
        if not re.match(r"^[a-zA-Z0-9_.-]{3,50}$", cleaned):
            raise ValueError("Username must be 3-50 characters and contain only letters, numbers, '.', '-', or '_'")
        return cleaned

    @field_validator("email")
    @classmethod
    def validate_email(cls, v: str) -> str:
        cleaned = v.strip().lower()
        if not re.match(r"^[^@\s]+@[^@\s]+\.[^@\s]+$", cleaned):
            raise ValueError("Please enter a valid email address")
        return cleaned

    @field_validator("phone")
    @classmethod
    def validate_phone(cls, v: Optional[str]) -> Optional[str]:
        if v is None:
            return None
        cleaned = v.strip()
        return cleaned or None

    @field_validator("role_name")
    @classmethod
    def validate_role_name(cls, v: str) -> str:
        cleaned = v.strip().lower()
        if cleaned not in ALLOWED_REGISTER_ROLES:
            raise ValueError(f"Role must be one of: {', '.join(ALLOWED_REGISTER_ROLES)}")
        return cleaned

    @field_validator("password")
    @classmethod
    def validate_password(cls, v: str) -> str:
        missing = []
        if len(v) < 8:
            missing.append("8+ chars")
        if not re.search(r"[A-Z]", v):
            missing.append("Uppercase")
        if not re.search(r"[a-z]", v):
            missing.append("Lowercase")
        if not re.search(r"[0-9]", v):
            missing.append("Number")
        if missing:
            raise ValueError(f"Password must include: {', '.join(missing)}")
        return v

class UserResponse(BaseModel):
    id: str
    username: str
    email: str
    full_name: str
    phone: Optional[str] = None
    role: str
    is_active: bool

    class Config:
        from_attributes = True
