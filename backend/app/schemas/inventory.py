from typing import Optional
from pydantic import BaseModel

class IngredientBase(BaseModel):
    name: str
    unit: str
    current_stock_quantity: float = 0.0
    reorder_level: float = 5.0
    cost_per_unit_paise: int = 0

class IngredientCreate(IngredientBase):
    pass

class IngredientResponse(IngredientBase):
    id: str

    class Config:
        from_attributes = True

class RecipeCreate(BaseModel):
    menu_item_id: str
    ingredient_id: str
    quantity_required: float

class StockMovementCreate(BaseModel):
    ingredient_id: str
    movement_type: str  # purchase_in, order_depletion, wastage_out, manual_adjustment
    quantity: float
    reference_id: Optional[str] = None
    notes: Optional[str] = None
