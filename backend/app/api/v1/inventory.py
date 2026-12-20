from typing import List
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session
from backend.app.database.session import get_db
from backend.app.models.inventory import Ingredient, StockMovement, Supplier, Purchase
from backend.app.schemas.inventory import (
    IngredientCreate, IngredientResponse, StockMovementCreate
)
from backend.app.api.deps import RequireRoles

router = APIRouter(prefix="/inventory", tags=["Inventory & Raw Materials"])

@router.get("/ingredients", response_model=List[IngredientResponse])
def list_ingredients(db: Session = Depends(get_db)):
    return db.query(Ingredient).order_by(Ingredient.name).all()

@router.post("/ingredients", response_model=IngredientResponse, dependencies=[Depends(RequireRoles(["admin"]))])
def create_ingredient(payload: IngredientCreate, db: Session = Depends(get_db)):
    existing = db.query(Ingredient).filter(Ingredient.name == payload.name).first()
    if existing:
        raise HTTPException(status_code=400, detail="Ingredient already exists")
    ing = Ingredient(**payload.model_dump())
    db.add(ing)
    db.commit()
    db.refresh(ing)
    return ing

@router.post("/movements", dependencies=[Depends(RequireRoles(["admin"]))])
def record_stock_movement(payload: StockMovementCreate, db: Session = Depends(get_db)):
    ing = db.query(Ingredient).filter(Ingredient.id == payload.ingredient_id).first()
    if not ing:
        raise HTTPException(status_code=404, detail="Ingredient not found")

    movement = StockMovement(
        ingredient_id=payload.ingredient_id,
        movement_type=payload.movement_type,
        quantity=payload.quantity,
        reference_id=payload.reference_id,
        notes=payload.notes
    )
    db.add(movement)

    # Update current stock level
    ing.current_stock_quantity += payload.quantity
    if ing.current_stock_quantity < 0:
        ing.current_stock_quantity = 0.0

    db.commit()
    return {
        "message": "Stock movement recorded",
        "new_stock_quantity": ing.current_stock_quantity,
        "is_low_stock": ing.current_stock_quantity <= ing.reorder_level
    }

@router.get("/alerts/low-stock")
def get_low_stock_alerts(db: Session = Depends(get_db)):
    low_stock = db.query(Ingredient).filter(Ingredient.current_stock_quantity <= Ingredient.reorder_level).all()
    return [{
        "ingredient_id": item.id,
        "name": item.name,
        "unit": item.unit,
        "current_stock": item.current_stock_quantity,
        "reorder_level": item.reorder_level
    } for item in low_stock]
