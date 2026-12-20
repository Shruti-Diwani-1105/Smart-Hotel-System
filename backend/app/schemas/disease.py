from typing import List, Literal, Optional
from pydantic import BaseModel, ConfigDict, field_validator


class DiseaseMenuRuleInput(BaseModel):
    menu_item_id: str
    rule_type: Literal["recommended", "restricted"]
    notes: Optional[str] = None


class DiseaseMenuRuleResponse(BaseModel):
    id: str
    menu_item_id: str
    menu_item_name: str
    menu_item_code: str
    category_name: Optional[str] = None
    kitchen_station_name: Optional[str] = None
    base_price_paise: int = 0
    tax_rate_percent: float = 5.0
    is_veg: bool = True
    is_available: bool = True
    description: Optional[str] = None
    rule_type: str
    notes: Optional[str] = None

    model_config = ConfigDict(from_attributes=True)


class DiseaseBase(BaseModel):
    name: str
    severity_level: Literal["mild", "moderate", "high", "critical"] = "moderate"
    description: Optional[str] = None
    avoid_ingredients: Optional[str] = None
    recommended_notes: Optional[str] = None
    is_active: bool = True

    @field_validator("name")
    @classmethod
    def validate_name(cls, v: str) -> str:
        cleaned = v.strip()
        if len(cleaned) < 2:
            raise ValueError("Disease name must be at least 2 characters.")
        return cleaned


class DiseaseCreate(DiseaseBase):
    menu_rules: List[DiseaseMenuRuleInput] = []


class DiseaseUpdate(BaseModel):
    name: Optional[str] = None
    severity_level: Optional[Literal["mild", "moderate", "high", "critical"]] = None
    description: Optional[str] = None
    avoid_ingredients: Optional[str] = None
    recommended_notes: Optional[str] = None
    is_active: Optional[bool] = None

    @field_validator("name")
    @classmethod
    def validate_name(cls, v: Optional[str]) -> Optional[str]:
        if v is None:
            return None
        cleaned = v.strip()
        if len(cleaned) < 2:
            raise ValueError("Disease name must be at least 2 characters.")
        return cleaned


class DiseaseMenuRulesBulkUpdate(BaseModel):
    rules: List[DiseaseMenuRuleInput]


class DiseaseResponse(DiseaseBase):
    id: str
    menu_rules: List[DiseaseMenuRuleResponse] = []

    model_config = ConfigDict(from_attributes=True)
