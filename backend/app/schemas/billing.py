from typing import Optional, List
from datetime import datetime
from pydantic import BaseModel, Field

class BillableItem(BaseModel):
    source_type: str  # food_order, room_rent, room_charge, service
    source_id: Optional[str] = None
    description: str
    quantity: float
    unit_price_paise: int
    tax_rate_percent: float
    tax_paise: int
    total_paise: int

class BillingPreviewResponse(BaseModel):
    reference_type: str  # table, room_booking, order
    reference_id: str
    customer_id: Optional[str] = None
    customer_name: Optional[str] = None
    customer_phone: Optional[str] = None
    room_id: Optional[str] = None
    room_number: Optional[str] = None
    table_id: Optional[str] = None
    table_number: Optional[str] = None
    items: List[BillableItem]
    subtotal_paise: int
    food_total_paise: int
    room_total_paise: int
    cgst_paise: int
    sgst_paise: int
    total_tax_paise: int
    gross_total_paise: int
    advance_paid_paise: int
    net_payable_paise: int

class InvoiceCreate(BaseModel):
    customer_id: Optional[str] = None
    room_booking_id: Optional[str] = None
    order_id: Optional[str] = None
    discount_paise: int = 0
    discount_reason: Optional[str] = None
    notes: Optional[str] = None
    room_status_after_checkout: str = "cleaning"  # cleaning, available

class PaymentCreate(BaseModel):
    invoice_id: Optional[str] = None
    customer_id: Optional[str] = None
    room_booking_id: Optional[str] = None
    payment_type: str = "settlement"  # advance, settlement, partial
    payment_method: str  # cash, upi, card_debit, card_credit, bank_transfer
    amount_paise: int
    transaction_reference: Optional[str] = None
    notes: Optional[str] = None

class PaymentResponse(BaseModel):
    id: str
    invoice_id: Optional[str] = None
    payment_type: str
    payment_method: str
    amount_paise: int
    transaction_reference: Optional[str] = None
    payment_time: datetime
    received_by_name: Optional[str] = None

    class Config:
        from_attributes = True

class InvoiceItemResponse(BaseModel):
    id: str
    source_type: str
    description: str
    quantity: float
    unit_price_paise: int
    tax_rate_percent: float
    tax_paise: int
    total_paise: int

    class Config:
        from_attributes = True

class InvoiceResponse(BaseModel):
    id: str
    invoice_number: str
    customer_id: str
    customer_name: Optional[str] = None
    customer_phone: Optional[str] = None
    room_booking_id: Optional[str] = None
    order_id: Optional[str] = None
    bill_type: Optional[str] = None
    room_id: Optional[str] = None
    room_number: Optional[str] = None
    table_id: Optional[str] = None
    table_number: Optional[str] = None
    order_number: Optional[str] = None
    booking_code: Optional[str] = None
    created_by_name: Optional[str] = None
    notes: Optional[str] = None
    subtotal_paise: int
    discount_paise: int
    discount_reason: Optional[str] = None
    cgst_paise: int
    sgst_paise: int
    tax_paise: int
    total_paise: int
    advance_adjusted_paise: int
    net_payable_paise: int
    paid_amount_paise: int
    balance_amount_paise: int
    payment_status: str
    created_at: datetime
    items: List[InvoiceItemResponse] = []
    payments: List[PaymentResponse] = []

    class Config:
        from_attributes = True


class RoomCategoryGstRate(BaseModel):
    id: str
    name: str
    code: str
    base_price_paise: int
    tax_rate_percent: float

    class Config:
        from_attributes = True


class GstSettingsResponse(BaseModel):
    restaurant_gst_rate: float
    hotel_room_gst_rate: float
    menu_items_count: int
    menu_gst_rates: List[float]
    room_categories: List[RoomCategoryGstRate]


class RoomCategoryGstUpdate(BaseModel):
    id: str
    tax_rate_percent: float = Field(ge=0, le=28)


class GstSettingsUpdate(BaseModel):
    restaurant_gst_rate: Optional[float] = Field(default=None, ge=0, le=28)
    hotel_room_gst_rate: Optional[float] = Field(default=None, ge=0, le=28)
    apply_to_all_menu_items: bool = False
    apply_to_all_room_categories: bool = False
    room_category_rates: Optional[List[RoomCategoryGstUpdate]] = None
