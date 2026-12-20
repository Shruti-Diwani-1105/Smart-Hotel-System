from typing import Optional, List
from datetime import datetime
from pydantic import BaseModel

class TableBase(BaseModel):
    table_number: str
    seating_capacity: int = 4
    category: str = "indoor"
    status: str = "available"

class TableCreate(TableBase):
    pass

class TableResponse(TableBase):
    id: str
    assigned_waiter_id: Optional[str] = None
    active_order_id: Optional[str] = None
    running_total_paise: Optional[int] = 0

    class Config:
        from_attributes = True

class FoodCategoryBase(BaseModel):
    name: str
    display_order: int = 0
    icon: Optional[str] = None
    is_active: bool = True

class FoodCategoryCreate(FoodCategoryBase):
    pass

class FoodCategoryResponse(FoodCategoryBase):
    id: str

    class Config:
        from_attributes = True

class MenuVariantBase(BaseModel):
    variant_name: str
    price_paise: int

class MenuVariantResponse(MenuVariantBase):
    id: str

    class Config:
        from_attributes = True

class MenuItemBase(BaseModel):
    category_id: str
    kitchen_station_id: str
    name: str
    code: str
    description: Optional[str] = None
    base_price_paise: int
    tax_rate_percent: float = 5.0
    is_veg: bool = True
    image_url: Optional[str] = None
    is_available: bool = True

class MenuItemCreate(MenuItemBase):
    variants: List[MenuVariantBase] = []

class MenuItemUpdate(BaseModel):
    category_id: Optional[str] = None
    kitchen_station_id: Optional[str] = None
    name: Optional[str] = None
    code: Optional[str] = None
    description: Optional[str] = None
    base_price_paise: Optional[int] = None
    tax_rate_percent: Optional[float] = None
    is_veg: Optional[bool] = None
    image_url: Optional[str] = None
    is_available: Optional[bool] = None

class MenuItemDiseaseTag(BaseModel):
    disease_id: str
    disease_name: str
    rule_type: str
    notes: Optional[str] = None

class MenuItemResponse(MenuItemBase):
    id: str
    variants: List[MenuVariantResponse] = []
    category_name: Optional[str] = None
    kitchen_station_name: Optional[str] = None
    disease_tags: List[MenuItemDiseaseTag] = []

    class Config:
        from_attributes = True

class OrderItemInput(BaseModel):
    menu_item_id: str
    menu_variant_id: Optional[str] = None
    quantity: int = 1
    cooking_notes: Optional[str] = None

class OrderCreate(BaseModel):
    order_type: str  # dine_in, takeaway, room_service, online
    table_id: Optional[str] = None
    room_booking_id: Optional[str] = None
    customer_name: Optional[str] = None
    customer_phone: Optional[str] = None
    special_instructions: Optional[str] = None
    idempotency_key: Optional[str] = None
    items: List[OrderItemInput]

class OrderItemResponse(BaseModel):
    id: str
    menu_item_id: str
    item_name: str
    variant_name: Optional[str] = None
    quantity: int
    unit_price_paise: int
    tax_rate_percent: float
    subtotal_paise: int
    tax_paise: int
    total_paise: int
    cooking_notes: Optional[str] = None
    item_status: str

    class Config:
        from_attributes = True

class OrderResponse(BaseModel):
    id: str
    order_number: str
    order_type: str
    table_id: Optional[str] = None
    table_number: Optional[str] = None
    room_booking_id: Optional[str] = None
    room_number: Optional[str] = None
    waiter_id: str
    waiter_name: Optional[str] = None
    status: str
    bill_requested: bool = False
    bill_requested_at: Optional[datetime] = None
    bill_requested_by_id: Optional[str] = None
    bill_requested_by_name: Optional[str] = None
    subtotal_paise: int
    tax_paise: int
    total_paise: int
    special_instructions: Optional[str] = None
    created_at: datetime
    items: List[OrderItemResponse] = []

    class Config:
        from_attributes = True
