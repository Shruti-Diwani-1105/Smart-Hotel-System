from typing import List, Optional
from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session
from backend.app.database.session import get_db
from backend.app.models.hotel import Room, RoomCategory, RoomBooking
from backend.app.schemas.hotel import (
    RoomCategoryCreate, RoomCategoryResponse,
    RoomCreate, RoomResponse, RoomStatusUpdate
)
from backend.app.api.deps import RequireRoles

router = APIRouter(prefix="/rooms", tags=["Rooms"])

@router.get("/categories", response_model=List[RoomCategoryResponse])
def get_room_categories(db: Session = Depends(get_db)):
    return db.query(RoomCategory).all()

@router.post("/categories", response_model=RoomCategoryResponse, dependencies=[Depends(RequireRoles(["admin"]))])
def create_room_category(payload: RoomCategoryCreate, db: Session = Depends(get_db)):
    existing = db.query(RoomCategory).filter(RoomCategory.code == payload.code).first()
    if existing:
        raise HTTPException(status_code=400, detail="Category code already exists")
    cat = RoomCategory(**payload.model_dump())
    db.add(cat)
    db.commit()
    db.refresh(cat)
    return cat

@router.get("/", response_model=List[RoomResponse])
def list_rooms(
    floor: Optional[int] = None,
    status: Optional[str] = None,
    category_id: Optional[str] = None,
    db: Session = Depends(get_db)
):
    query = db.query(Room)
    if floor is not None:
        query = query.filter(Room.floor == floor)
    if status:
        query = query.filter(Room.status == status)
    if category_id:
        query = query.filter(Room.category_id == category_id)
    return query.order_by(Room.room_number).all()

@router.post("/", response_model=RoomResponse, dependencies=[Depends(RequireRoles(["admin"]))])
def create_room(payload: RoomCreate, db: Session = Depends(get_db)):
    existing = db.query(Room).filter(Room.room_number == payload.room_number).first()
    if existing:
        raise HTTPException(status_code=400, detail=f"Room {payload.room_number} already exists")
    room = Room(**payload.model_dump())
    db.add(room)
    db.commit()
    db.refresh(room)
    return room


@router.delete("/{room_id}", dependencies=[Depends(RequireRoles(["admin"]))])
def delete_room(room_id: str, db: Session = Depends(get_db)):
    room = db.query(Room).filter(Room.id == room_id).first()
    if not room:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Room not found")

    active_booking = db.query(RoomBooking).filter(
        RoomBooking.room_id == room.id,
        RoomBooking.status == "active",
    ).first()
    if room.status in ("occupied", "reserved") or active_booking:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Cannot remove Room {room.room_number} while it is occupied or has an active booking.",
        )

    has_history = db.query(RoomBooking).filter(RoomBooking.room_id == room.id).first()
    if has_history:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Cannot remove Room {room.room_number} because it has past booking history. Set it to Maintenance instead.",
        )

    room_number = room.room_number
    db.delete(room)
    db.commit()
    return {"message": f"Room {room_number} removed"}

@router.patch("/{room_id}/status", response_model=RoomResponse, dependencies=[Depends(RequireRoles(["receptionist", "admin"]))])
def update_room_status(room_id: str, payload: RoomStatusUpdate, db: Session = Depends(get_db)):
    room = db.query(Room).filter(Room.id == room_id).first()
    if not room:
        raise HTTPException(status_code=404, detail="Room not found")
    room.status = payload.status
    if payload.notes is not None:
        room.notes = payload.notes or None
    db.commit()
    db.refresh(room)
    return room


@router.delete("/{room_id}", dependencies=[Depends(RequireRoles(["admin"]))])
def delete_room(room_id: str, db: Session = Depends(get_db)):
    room = db.query(Room).filter(Room.id == room_id).first()
    if not room:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Room not found")

    active_booking = db.query(RoomBooking).filter(
        RoomBooking.room_id == room.id,
        RoomBooking.status == "active",
    ).first()
    if room.status in ("occupied", "reserved") or active_booking:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Cannot remove Room {room.room_number} while it is occupied or has an active booking.",
        )

    has_history = db.query(RoomBooking).filter(RoomBooking.room_id == room.id).first()
    if has_history:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Cannot remove Room {room.room_number} because it has past booking history. Set it to Maintenance instead.",
        )

    room_number = room.room_number
    db.delete(room)
    db.commit()
    return {"message": f"Room {room_number} removed"}
