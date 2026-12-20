from typing import List
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import func
from sqlalchemy.orm import Session
from backend.app.database.session import get_db
from backend.app.models.restaurant import Disease, DiseaseMenuRule, MenuItem
from backend.app.schemas.disease import (
    DiseaseCreate,
    DiseaseMenuRuleInput,
    DiseaseMenuRuleResponse,
    DiseaseMenuRulesBulkUpdate,
    DiseaseResponse,
    DiseaseUpdate,
)
from backend.app.api.deps import RequireRoles, get_current_user

router = APIRouter(prefix="/diseases", tags=["Disease & Dietary Menu Management"])


def _serialize_disease(disease: Disease) -> DiseaseResponse:
    rules = []
    for rule in disease.menu_rules or []:
        if rule.menu_item is None:
            continue
        rules.append(
            DiseaseMenuRuleResponse(
                id=rule.id,
                menu_item_id=rule.menu_item_id,
                menu_item_name=rule.menu_item.name,
                menu_item_code=rule.menu_item.code,
                category_name=rule.menu_item.category.name if rule.menu_item.category else None,
                kitchen_station_name=rule.menu_item.kitchen_station.name if rule.menu_item.kitchen_station else None,
                base_price_paise=rule.menu_item.base_price_paise,
                tax_rate_percent=rule.menu_item.tax_rate_percent,
                is_veg=rule.menu_item.is_veg,
                is_available=rule.menu_item.is_available,
                description=rule.menu_item.description,
                rule_type=rule.rule_type,
                notes=rule.notes,
            )
        )
    rules.sort(key=lambda r: (r.rule_type, r.menu_item_name))
    return DiseaseResponse(
        id=disease.id,
        name=disease.name,
        severity_level=disease.severity_level,
        description=disease.description,
        avoid_ingredients=disease.avoid_ingredients,
        recommended_notes=disease.recommended_notes,
        is_active=disease.is_active,
        menu_rules=rules,
    )


def _apply_menu_rules(disease: Disease, rules: List[DiseaseMenuRuleInput], db: Session) -> None:
    if not rules:
        return
    requested_ids = {r.menu_item_id for r in rules}
    existing_items = {
        mi.id
        for mi in db.query(MenuItem.id).filter(MenuItem.id.in_(requested_ids)).all()
    }
    missing = requested_ids - existing_items
    if missing:
        raise HTTPException(status_code=400, detail="One or more selected menu items do not exist.")

    seen = set()
    for rule_in in rules:
        if rule_in.menu_item_id in seen:
            continue
        seen.add(rule_in.menu_item_id)
        db.add(
            DiseaseMenuRule(
                disease_id=disease.id,
                menu_item_id=rule_in.menu_item_id,
                rule_type=rule_in.rule_type,
                notes=rule_in.notes.strip() if rule_in.notes else None,
            )
        )


@router.get("/", response_model=List[DiseaseResponse], dependencies=[Depends(get_current_user)])
def list_diseases(db: Session = Depends(get_db)):
    diseases = db.query(Disease).order_by(Disease.name.asc()).all()
    return [_serialize_disease(d) for d in diseases]


@router.post("/", response_model=DiseaseResponse, dependencies=[Depends(RequireRoles(["admin"]))])
def create_disease(payload: DiseaseCreate, db: Session = Depends(get_db)):
    existing = (
        db.query(Disease)
        .filter(func.lower(Disease.name) == payload.name.lower())
        .first()
    )
    if existing:
        raise HTTPException(status_code=400, detail=f"Disease '{payload.name}' already exists.")

    disease = Disease(
        name=payload.name,
        severity_level=payload.severity_level,
        description=payload.description,
        avoid_ingredients=payload.avoid_ingredients,
        recommended_notes=payload.recommended_notes,
        is_active=payload.is_active,
    )
    db.add(disease)
    db.flush()

    _apply_menu_rules(disease, payload.menu_rules, db)

    db.commit()
    db.refresh(disease)
    return _serialize_disease(disease)


@router.put("/{disease_id}", response_model=DiseaseResponse, dependencies=[Depends(RequireRoles(["admin"]))])
def update_disease(disease_id: str, payload: DiseaseUpdate, db: Session = Depends(get_db)):
    disease = db.query(Disease).filter(Disease.id == disease_id).first()
    if not disease:
        raise HTTPException(status_code=404, detail="Disease not found")

    update_data = payload.model_dump(exclude_unset=True)
    if "name" in update_data and update_data["name"] is not None:
        dup = (
            db.query(Disease)
            .filter(func.lower(Disease.name) == update_data["name"].lower(), Disease.id != disease_id)
            .first()
        )
        if dup:
            raise HTTPException(status_code=400, detail=f"Disease '{update_data['name']}' already exists.")

    for key, value in update_data.items():
        setattr(disease, key, value)

    db.commit()
    db.refresh(disease)
    return _serialize_disease(disease)


@router.put("/{disease_id}/menu-rules", response_model=DiseaseResponse, dependencies=[Depends(RequireRoles(["admin"]))])
def update_disease_menu_rules(
    disease_id: str,
    payload: DiseaseMenuRulesBulkUpdate,
    db: Session = Depends(get_db),
):
    disease = db.query(Disease).filter(Disease.id == disease_id).first()
    if not disease:
        raise HTTPException(status_code=404, detail="Disease not found")

    db.query(DiseaseMenuRule).filter(DiseaseMenuRule.disease_id == disease_id).delete()
    db.flush()
    _apply_menu_rules(disease, payload.rules, db)

    db.commit()
    db.refresh(disease)
    return _serialize_disease(disease)


@router.delete("/{disease_id}", dependencies=[Depends(RequireRoles(["admin"]))])
def delete_disease(disease_id: str, db: Session = Depends(get_db)):
    disease = db.query(Disease).filter(Disease.id == disease_id).first()
    if not disease:
        raise HTTPException(status_code=404, detail="Disease not found")

    name = disease.name
    db.delete(disease)
    db.commit()
    return {"message": f"Disease '{name}' deleted successfully"}
