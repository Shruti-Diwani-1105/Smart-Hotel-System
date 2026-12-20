from typing import List, Optional
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session
from backend.app.database.session import get_db
from backend.app.models.restaurant import FoodCategory, MenuItem, MenuVariant, OrderItem
from backend.app.models.kitchen import KitchenStation
from backend.app.schemas.restaurant import (
    FoodCategoryCreate, FoodCategoryResponse,
    MenuItemCreate, MenuItemUpdate, MenuItemResponse
)
from backend.app.api.deps import RequireRoles

router = APIRouter(prefix="/menu", tags=["Menu & Food Catalog"])


def _serialize_menu_item(item: MenuItem) -> MenuItemResponse:
    return MenuItemResponse(
        id=item.id,
        category_id=item.category_id,
        kitchen_station_id=item.kitchen_station_id,
        name=item.name,
        code=item.code,
        description=item.description,
        base_price_paise=item.base_price_paise,
        tax_rate_percent=item.tax_rate_percent,
        is_veg=item.is_veg,
        image_url=item.image_url,
        is_available=item.is_available,
        category_name=item.category.name if item.category else None,
        kitchen_station_name=item.kitchen_station.name if item.kitchen_station else None,
        variants=[
            {"id": v.id, "variant_name": v.variant_name, "price_paise": v.price_paise}
            for v in item.variants
        ],
        disease_tags=[
            {
                "disease_id": rule.disease_id,
                "disease_name": rule.disease.name,
                "rule_type": rule.rule_type,
                "notes": rule.notes,
            }
            for rule in (item.disease_rules or [])
            if rule.disease is not None
        ],
    )

@router.get("/categories", response_model=List[FoodCategoryResponse])
def get_categories(db: Session = Depends(get_db)):
    return db.query(FoodCategory).order_by(FoodCategory.display_order).all()

@router.post("/categories", response_model=FoodCategoryResponse, dependencies=[Depends(RequireRoles(["admin"]))])
def create_category(payload: FoodCategoryCreate, db: Session = Depends(get_db)):
    existing = db.query(FoodCategory).filter(FoodCategory.name == payload.name).first()
    if existing:
        raise HTTPException(status_code=400, detail="Category name already exists")
    cat = FoodCategory(**payload.model_dump())
    db.add(cat)
    db.commit()
    db.refresh(cat)
    return cat

@router.get("/items", response_model=List[MenuItemResponse])
def list_menu_items(
    category_id: Optional[str] = None,
    veg_only: Optional[bool] = None,
    available_only: Optional[bool] = None,
    search: Optional[str] = None,
    db: Session = Depends(get_db)
):
    query = db.query(MenuItem)
    if category_id:
        query = query.filter(MenuItem.category_id == category_id)
    if veg_only is not None and veg_only:
        query = query.filter(MenuItem.is_veg == True)
    if available_only is not None and available_only:
        query = query.filter(MenuItem.is_available == True)
    if search:
        query = query.filter(MenuItem.name.ilike(f"%{search}%"))

    items = query.order_by(MenuItem.name).all()
    return [_serialize_menu_item(item) for item in items]

@router.post("/items", response_model=MenuItemResponse, dependencies=[Depends(RequireRoles(["admin"]))])
def create_menu_item(payload: MenuItemCreate, db: Session = Depends(get_db)):
    existing = db.query(MenuItem).filter(MenuItem.code == payload.code).first()
    if existing:
        raise HTTPException(status_code=400, detail=f"Item code {payload.code} already exists")

    if not db.query(FoodCategory).filter(FoodCategory.id == payload.category_id).first():
        raise HTTPException(status_code=400, detail="Invalid category_id")
    if not db.query(KitchenStation).filter(KitchenStation.id == payload.kitchen_station_id).first():
        raise HTTPException(status_code=400, detail="Invalid kitchen_station_id")

    item_dict = payload.model_dump(exclude={"variants"})
    item = MenuItem(**item_dict)
    db.add(item)
    db.flush()

    for v in payload.variants:
        variant = MenuVariant(menu_item_id=item.id, variant_name=v.variant_name, price_paise=v.price_paise)
        db.add(variant)

    db.commit()
    db.refresh(item)
    return _serialize_menu_item(item)

@router.put("/items/{item_id}", response_model=MenuItemResponse, dependencies=[Depends(RequireRoles(["admin"]))])
def update_menu_item(item_id: str, payload: MenuItemUpdate, db: Session = Depends(get_db)):
    item = db.query(MenuItem).filter(MenuItem.id == item_id).first()
    if not item:
        raise HTTPException(status_code=404, detail="Menu item not found")

    update_data = payload.model_dump(exclude_unset=True)
    if "code" in update_data and update_data["code"] != item.code:
        dup = db.query(MenuItem).filter(MenuItem.code == update_data["code"]).first()
        if dup:
            raise HTTPException(status_code=400, detail=f"Item code {update_data['code']} already exists")
    if "category_id" in update_data:
        if not db.query(FoodCategory).filter(FoodCategory.id == update_data["category_id"]).first():
            raise HTTPException(status_code=400, detail="Invalid category_id")
    if "kitchen_station_id" in update_data:
        if not db.query(KitchenStation).filter(KitchenStation.id == update_data["kitchen_station_id"]).first():
            raise HTTPException(status_code=400, detail="Invalid kitchen_station_id")

    for key, value in update_data.items():
        setattr(item, key, value)

    db.commit()
    db.refresh(item)
    return _serialize_menu_item(item)

@router.delete("/items/{item_id}", dependencies=[Depends(RequireRoles(["admin"]))])
def delete_menu_item(item_id: str, db: Session = Depends(get_db)):
    item = db.query(MenuItem).filter(MenuItem.id == item_id).first()
    if not item:
        raise HTTPException(status_code=404, detail="Menu item not found")

    has_orders = db.query(OrderItem).filter(OrderItem.menu_item_id == item_id).first()
    if has_orders:
        raise HTTPException(
            status_code=400,
            detail="Cannot delete menu item with existing order history. Mark it unavailable instead."
        )

    db.delete(item)
    db.commit()
    return {"message": f"{item.name} deleted from menu"}

@router.patch("/items/{item_id}/availability", dependencies=[Depends(RequireRoles(["admin", "chef"]))])
def toggle_availability(item_id: str, is_available: bool, db: Session = Depends(get_db)):
    item = db.query(MenuItem).filter(MenuItem.id == item_id).first()
    if not item:
        raise HTTPException(status_code=404, detail="Item not found")
    item.is_available = is_available
    db.commit()
    return {"message": f"{item.name} availability set to {is_available}"}
