import re
from typing import Optional, List
from datetime import datetime
from pydantic import BaseModel, Field, field_validator

class RoomCategoryBase(BaseModel):
    name: str
    code: str
    description: Optional[str] = None
    base_price_paise: int
    tax_rate_percent: float = 5.0
    max_adults: int = 2
    max_children: int = 1
    facilities: List[str] = []

class RoomCategoryCreate(RoomCategoryBase):
    pass

class RoomCategoryResponse(RoomCategoryBase):
    id: str

    class Config:
        from_attributes = True

class RoomBase(BaseModel):
    room_number: str
    floor: int
    category_id: str
    status: str = "available"
    notes: Optional[str] = None
    amenities: List[str] = []

class RoomCreate(RoomBase):
    pass

class RoomResponse(RoomBase):
    id: str
    category: Optional[RoomCategoryResponse] = None

    class Config:
        from_attributes = True

class RoomStatusUpdate(BaseModel):
    status: str  # available, reserved, occupied, cleaning, maintenance
    notes: Optional[str] = None

class CustomerCreate(BaseModel):
    name: str
    phone: str
    email: Optional[str] = None
    address: Optional[str] = None
    id_proof_type: Optional[str] = None
    id_proof_number: Optional[str] = None
    gstin: Optional[str] = None
    customer_type: str = "regular"

class CustomerResponse(CustomerCreate):
    id: str
    outstanding_balance_paise: int

    class Config:
        from_attributes = True

class CheckInRequest(BaseModel):
    customer_name: str
    customer_phone: str
    customer_email: str
    customer_id_proof_type: str
    customer_id_proof_number: str
    room_id: str
    expected_check_out_time: datetime
    adults_count: int = Field(default=1, ge=1)
    children_count: int = Field(default=0, ge=0)
    male_count: int = Field(default=0, ge=0)
    female_count: int = Field(default=0, ge=0)
    advance_paid_paise: int = 0
    advance_payment_method: Optional[str] = "cash"
    advance_payment_reference: Optional[str] = None
    special_requests: Optional[str] = None

    @field_validator("customer_phone")
    @classmethod
    def validate_customer_phone(cls, v: str) -> str:
        cleaned = (v or "").strip()
        if not re.fullmatch(r"\d{10}", cleaned):
            raise ValueError("Mobile number must be exactly 10 digits")
        return cleaned

    @field_validator("customer_email")
    @classmethod
    def validate_customer_email(cls, v: str) -> str:
        cleaned = (v or "").strip()
        if not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", cleaned):
            raise ValueError("Valid email address is required")
        return cleaned

    @field_validator("customer_id_proof_type", "customer_id_proof_number")
    @classmethod
    def validate_required_id_proof(cls, v: str) -> str:
        cleaned = (v or "").strip()
        if not cleaned:
            raise ValueError("ID proof type and ID proof number are required")
        return cleaned

class RoomChargeCreate(BaseModel):
    charge_type: str  # extra_bed, additional_guest, late_checkout, early_checkin, laundry, minibar, other
    description: str
    amount_paise: int
    tax_paise: int = 0

class RoomBookingResponse(BaseModel):
    id: str
    booking_code: str
    customer: CustomerResponse
    room: RoomResponse
    check_in_time: datetime
    expected_check_out_time: datetime
    actual_check_out_time: Optional[datetime] = None
    adults_count: int
    children_count: int
    male_count: int = 0
    female_count: int = 0
    daily_rate_paise: int
    advance_paid_paise: int
    status: str

    class Config:
        from_attributes = True
