import re
from typing import Optional
from pydantic import BaseModel, field_validator

ALLOWED_REGISTER_ROLES = ("receptionist", "cashier", "waiter", "chef")


def validate_password_strength(password: str) -> str:
    """Validate that a password meets complexity requirements."""
    missing = []
    if len(password) < 8:
        missing.append("8+ chars")
    if not re.search(r"[A-Z]", password):
        missing.append("Uppercase")
    if not re.search(r"[a-z]", password):
        missing.append("Lowercase")
    if not re.search(r"[0-9]", password):
        missing.append("Number")
    if missing:
        raise ValueError(f"Password must include: {', '.join(missing)}")
    return password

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
        return validate_password_strength(v)


class ForgotPasswordRequest(BaseModel):
    email_or_username: str

    @field_validator("email_or_username")
    @classmethod
    def validate_identifier(cls, v: str) -> str:
        cleaned = v.strip()
        if not cleaned:
            raise ValueError("Please enter your email address or username")
        return cleaned


class ForgotPasswordResponse(BaseModel):
    message: str
    delivery_mode: str
    expires_in_minutes: int
    reset_code: Optional[str] = None


class VerifyResetOtpRequest(BaseModel):
    email_or_username: str
    code: str

    @field_validator("email_or_username")
    @classmethod
    def validate_identifier(cls, v: str) -> str:
        cleaned = v.strip()
        if not cleaned:
            raise ValueError("Please enter your email address or username")
        return cleaned

    @field_validator("code")
    @classmethod
    def validate_code(cls, v: str) -> str:
        cleaned = v.strip()
        if not re.match(r"^\d{6}$", cleaned):
            raise ValueError("Reset code must be a 6-digit number")
        return cleaned


class VerifyResetOtpResponse(BaseModel):
    message: str
    verified: bool = True


class ResetPasswordRequest(BaseModel):
    email_or_username: str
    code: str
    new_password: str

    @field_validator("email_or_username")
    @classmethod
    def validate_identifier(cls, v: str) -> str:
        cleaned = v.strip()
        if not cleaned:
            raise ValueError("Please enter your email address or username")
        return cleaned

    @field_validator("code")
    @classmethod
    def validate_code(cls, v: str) -> str:
        cleaned = v.strip()
        if not re.match(r"^\d{6}$", cleaned):
            raise ValueError("Reset code must be a 6-digit number")
        return cleaned

    @field_validator("new_password")
    @classmethod
    def validate_new_password(cls, v: str) -> str:
        return validate_password_strength(v)


class ResetPasswordResponse(BaseModel):
    message: str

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
