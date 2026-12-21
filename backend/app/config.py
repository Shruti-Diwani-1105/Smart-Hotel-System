import os
from typing import List, Optional
from pydantic_settings import BaseSettings

class Settings(BaseSettings):
    PROJECT_NAME: str = "Smart Hotel & Restaurant System"
    API_V1_STR: str = "/api/v1"
    SECRET_KEY: str = os.getenv("SECRET_KEY", "smart-hotel-restaurant-jwt-production-secret-key-32bytes-min")
    ALGORITHM: str = "HS256"
    # None means sessions remain active until the user explicitly logs out
    ACCESS_TOKEN_EXPIRE_MINUTES: Optional[int] = None
    REFRESH_TOKEN_EXPIRE_DAYS: Optional[int] = None

    HOST: str = "0.0.0.0"
    PORT: int = 8000
    ALLOWED_ORIGINS: List[str] = ["*"]

    # Database configuration: defaults to local PostgreSQL, with fallback to SQLite for portable dev / tests
    DATABASE_URL: str = os.getenv(
        "DATABASE_URL", 
        "sqlite:///./smart_hotel_dev.db"
    )

    # Hotel & Restaurant Profile
    BUSINESS_NAME: str = "Grand Imperial Hotel & Gourmet Restaurant"
    BUSINESS_ADDRESS: str = "108 Royal Heritage Boulevard, New Delhi, India"
    BUSINESS_PHONE: str = "+91 98765 43210"
    BUSINESS_EMAIL: str = "contact@grandimperialpalace.com"
    BUSINESS_GSTIN: str = "07AAAAA0000A1Z5"
    CURRENCY_CODE: str = "INR"
    CURRENCY_SYMBOL: str = "₹"

    # Password Reset / Optional SMTP Configuration
    SMTP_HOST: Optional[str] = None
    SMTP_PORT: int = 587
    SMTP_USER: Optional[str] = None
    SMTP_PASSWORD: Optional[str] = None
    SMTP_FROM_EMAIL: Optional[str] = None
    SMTP_USE_TLS: bool = True
    PASSWORD_RESET_EXPIRE_MINUTES: int = 15

    # Default Tax Rates (in percent)
    RESTAURANT_CGST_RATE: float = 2.5
    RESTAURANT_SGST_RATE: float = 2.5
    HOTEL_ROOM_GST_RATE: float = 5.0  # 2.5% CGST + 2.5% SGST

    class Config:
        case_sensitive = True
        env_file = ".env"
        extra = "ignore"

settings = Settings()
