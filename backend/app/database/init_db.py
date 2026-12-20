from datetime import datetime, timezone
from sqlalchemy import inspect, text
from sqlalchemy.orm import Session
from backend.app.database.session import engine, Base
from backend.app.models.user import Role, User
from backend.app.models.hotel import RoomCategory, Room, Customer
from backend.app.models.restaurant import Table, FoodCategory, MenuItem, MenuVariant, Disease, DiseaseMenuRule
from backend.app.models.kitchen import KitchenStation
from backend.app.models.billing import TaxConfiguration
from backend.app.models.inventory import Ingredient
from backend.app.auth.security import get_password_hash


def _ensure_order_bill_request_columns():
    """Add bill-transfer tracking columns to existing orders tables without requiring a destructive reset."""
    inspector = inspect(engine)
    if "orders" not in inspector.get_table_names():
        return
    existing_cols = {col["name"] for col in inspector.get_columns("orders")}
    alter_statements = []
    if "bill_requested" not in existing_cols:
        alter_statements.append("ALTER TABLE orders ADD COLUMN bill_requested BOOLEAN NOT NULL DEFAULT FALSE")
    if "bill_requested_at" not in existing_cols:
        alter_statements.append("ALTER TABLE orders ADD COLUMN bill_requested_at TIMESTAMP NULL")
    if "bill_requested_by_id" not in existing_cols:
        alter_statements.append("ALTER TABLE orders ADD COLUMN bill_requested_by_id VARCHAR(36) NULL")
    if alter_statements:
        with engine.begin() as conn:
            for stmt in alter_statements:
                conn.execute(text(stmt))


def _ensure_room_booking_gender_columns():
    """Add male/female guest count columns to existing room_bookings tables without requiring a destructive reset."""
    inspector = inspect(engine)
    if "room_bookings" not in inspector.get_table_names():
        return
    existing_cols = {col["name"] for col in inspector.get_columns("room_bookings")}
    alter_statements = []
    if "male_count" not in existing_cols:
        alter_statements.append("ALTER TABLE room_bookings ADD COLUMN male_count INTEGER NOT NULL DEFAULT 0")
    if "female_count" not in existing_cols:
        alter_statements.append("ALTER TABLE room_bookings ADD COLUMN female_count INTEGER NOT NULL DEFAULT 0")
    if alter_statements:
        with engine.begin() as conn:
            for stmt in alter_statements:
                conn.execute(text(stmt))


def init_db(db: Session):
    # Create all tables in database
    Base.metadata.create_all(bind=engine)
    _ensure_order_bill_request_columns()
    _ensure_room_booking_gender_columns()

    # 1. Seed Roles (5 roles: admin, receptionist, cashier, waiter, chef)
    roles_data = [
        ("admin", "System administration, financial reports, menu, room, table, employee and inventory management", ["*"]),
        ("receptionist", "Guest registration, room reservations, check-in, check-out and room charges", ["rooms.*", "reservations.*", "customers.*"]),
        ("cashier", "Billing, invoices, settlement, payments, receipts, inventory view and GST reports", ["billing.*", "payments.*", "invoices.*", "orders.view", "inventory.view", "reports.view"]),
        ("waiter", "Mobile order entry, table occupancy, food cart submission and bill requests", ["orders.create", "tables.view", "menu.view"]),
        ("chef", "Kitchen display system, order item acceptance and preparation timers", ["kitchen.*", "menu.availability"])
    ]

    roles_dict = {}
    for name, desc, perms in roles_data:
        role = db.query(Role).filter(Role.name == name).first()
        if not role:
            role = Role(name=name, description=desc, permissions=perms)
            db.add(role)
            db.flush()
        else:
            role.description = desc
            role.permissions = perms
        roles_dict[name] = role

    # Remove deprecated roles ('owner', 'manager') if present from an older DB
    obsolete_roles = db.query(Role).filter(Role.name.notin_(list(roles_dict.keys()))).all()
    if obsolete_roles:
        obsolete_role_ids = [r.id for r in obsolete_roles]
        obsolete_users = db.query(User).filter(User.role_id.in_(obsolete_role_ids)).all()
        for u in obsolete_users:
            if u.username in ("owner", "manager"):
                # Delete seeded deprecated users if unreferenced; otherwise reassign to admin and deactivate
                has_refs = bool(
                    u.orders_taken or u.invoices_created or u.payments_received or u.shifts
                )
                if not has_refs:
                    db.delete(u)
                else:
                    u.role_id = roles_dict["admin"].id
                    u.is_active = False
            else:
                u.role_id = roles_dict["admin"].id
        db.flush()
        for r in obsolete_roles:
            db.delete(r)
        db.flush()

    # 2. Seed Default Users for all 5 roles
    users_data = [
        ("admin", "admin@gmail.com", "admin123", "Rajesh Sharma (System Admin)", "9876500002", "admin"),
        ("reception", "reception@gmail.com", "hotel123", "Pooja Patel (Head Receptionist)", "9876500004", "receptionist"),
        ("cashier", "cashier@gmail.com", "cash123", "Suresh Kumar (Chief Cashier)", "9876500005", "cashier"),
        ("waiter1", "waiter1@gmail.com", "waiter123", "Rohan Mehta (Senior Waiter)", "9876500006", "waiter"),
        ("chef1", "chef1@gmail.com", "chef123", "Chef Sanjeev Kapoor (Executive Chef)", "9876500007", "chef")
    ]

    for uname, email, pwd, fname, ph, rname in users_data:
        user = db.query(User).filter(User.username == uname).first()
        if not user:
            user = User(
                username=uname,
                email=email,
                hashed_password=get_password_hash(pwd),
                full_name=fname,
                phone=ph,
                is_active=True,
                role_id=roles_dict[rname].id
            )
            db.add(user)
        elif user.email != email and user.email.endswith("@grandimperial.com"):
            existing_email_owner = db.query(User).filter(User.email == email).first()
            if not existing_email_owner:
                user.email = email

    # 3. Seed Kitchen Stations
    stations_data = [
        ("Main Kitchen", "MAIN", "Curries, grills, tandoor and hot meals"),
        ("Beverage Counter", "BEV", "Mocktails, coffee, fresh juices and hot beverages"),
        ("Bakery", "BAKE", "Artisanal breads, pizzas and rolls"),
        ("Dessert Counter", "DESSERT", "Ice creams, pastries, puddings and sweets")
    ]
    station_dict = {}
    for name, code, desc in stations_data:
        st = db.query(KitchenStation).filter(KitchenStation.code == code).first()
        if not st:
            st = KitchenStation(name=name, code=code, description=desc, is_active=True)
            db.add(st)
            db.flush()
        station_dict[code] = st

    # 4. Seed Room Categories (5.0% GST = 2.5% CGST + 2.5% SGST)
    room_cats = [
        ("Standard Deluxe", "STD", "Cozy modern room with queen bed, Wi-Fi & AC", 250000, 5.0, 2, 1, ["Wi-Fi", "AC", "Smart TV"]),
        ("Executive Suite", "STE", "Spacious suite with city view, king bed and work desk", 450000, 5.0, 2, 2, ["Wi-Fi", "AC", "Smart TV", "Mini Fridge", "Bathtub"]),
        ("Royal Heritage Villa", "ROYAL", "Ultra-luxury suite with lounge, balcony and jacuzzi", 850000, 5.0, 4, 2, ["Wi-Fi", "AC", "Smart TV", "Jacuzzi", "Balcony", "Butler Service"])
    ]
    cat_dict = {}
    for name, code, desc, base_paise, tax_pct, adults, kids, facs in room_cats:
        rc = db.query(RoomCategory).filter(RoomCategory.code == code).first()
        if not rc:
            rc = RoomCategory(
                name=name, code=code, description=desc, base_price_paise=base_paise,
                tax_rate_percent=tax_pct, max_adults=adults, max_children=kids, facilities=facs
            )
            db.add(rc)
            db.flush()
        elif rc.tax_rate_percent in (12.0, 18.0):
            rc.tax_rate_percent = tax_pct
        cat_dict[code] = rc

    # 5. Seed Rooms
    rooms_seed = [
        ("101", 1, "STD"), ("102", 1, "STD"), ("103", 1, "STD"),
        ("201", 2, "STE"), ("202", 2, "STE"),
        ("301", 3, "ROYAL")
    ]
    for rnum, floor, ccode in rooms_seed:
        r = db.query(Room).filter(Room.room_number == rnum).first()
        if not r:
            r = Room(room_number=rnum, floor=floor, category_id=cat_dict[ccode].id, status="available")
            db.add(r)

    # 6. Seed Restaurant Tables
    tables_seed = [
        ("T-01", 2, "indoor"), ("T-02", 4, "indoor"), ("T-03", 4, "indoor"),
        ("T-04", 6, "indoor"), ("T-05", 2, "outdoor"), ("T-06", 4, "outdoor"),
        ("VIP-01", 8, "vip")
    ]
    for tnum, cap, cat in tables_seed:
        t = db.query(Table).filter(Table.table_number == tnum).first()
        if not t:
            t = Table(table_number=tnum, seating_capacity=cap, category=cat, status="available")
            db.add(t)

    # 7. Seed Food Categories & Menu Items
    food_cats = [
        ("Starters", 1, "utensils"),
        ("Main Course", 2, "drumstick-bite"),
        ("Breads & Rice", 3, "bread-slice"),
        ("Beverages", 4, "glass-martini"),
        ("Desserts", 5, "ice-cream")
    ]
    fcat_dict = {}
    for name, order, icon in food_cats:
        fc = db.query(FoodCategory).filter(FoodCategory.name == name).first()
        if not fc:
            fc = FoodCategory(name=name, display_order=order, icon=icon, is_active=True)
            db.add(fc)
            db.flush()
        fcat_dict[name] = fc

    menu_seed = [
        ("Paneer Tikka Angara", "STAR-01", "Cottage cheese marinated in royal spices & roasted in clay tandoor", 32000, "Starters", "MAIN", True),
        ("Murgh Malai Tikka", "STAR-02", "Tender chicken morsels blended with cream, cheese and cardamom", 42000, "Starters", "MAIN", False),
        ("Dal Makhani Bukhara", "MAIN-01", "Black lentils slow-cooked overnight with churned butter and cream", 36000, "Main Course", "MAIN", True),
        ("Butter Chicken Imperial", "MAIN-02", "Smoked tandoori chicken simmered in rich velvety makhani gravy", 48000, "Main Course", "MAIN", False),
        ("Paneer Butter Masala", "MAIN-03", "Cubes of fresh paneer in aromatic tomato cashew nut gravy", 38000, "Main Course", "MAIN", True),
        ("Butter Garlic Naan", "BRD-01", "Crisp refined flour bread baked in tandoor with roasted garlic", 9000, "Breads & Rice", "MAIN", True),
        ("Dum Dum Biryani", "BRD-02", "Long grain basmati rice layered with fragrant saffron spices", 45000, "Breads & Rice", "MAIN", True),
        ("Woodfired Margherita Pizza", "BAK-01", "Classic Neapolitan crust with san marzano sauce & fresh mozzarella", 49000, "Main Course", "BAKE", True),
        ("Cold Brew Iced Latte", "BEV-01", "Slow-steeped Arabica coffee poured over chilled milk and vanilla", 22000, "Beverages", "BEV", True),
        ("Fresh Royal Mint Mojito", "BEV-02", "Muddled fresh mint leaves, zesty lime and crushed ice", 18000, "Beverages", "BEV", True),
        ("Warm Belgium Brownie Sundae", "DES-01", "Decadent dark chocolate brownie crowned with vanilla gelato", 26000, "Desserts", "DESSERT", True)
    ]

    for name, code, desc, price_paise, fcname, stcode, is_veg in menu_seed:
        mi = db.query(MenuItem).filter(MenuItem.code == code).first()
        if not mi:
            mi = MenuItem(
                name=name, code=code, description=desc, base_price_paise=price_paise,
                tax_rate_percent=5.0, is_veg=is_veg, is_available=True,
                category_id=fcat_dict[fcname].id,
                kitchen_station_id=station_dict[stcode].id
            )
            db.add(mi)

    db.flush()

    # 7b. Seed initial Disease & Dietary Profiles (only if empty)
    if db.query(Disease).count() == 0:
        menu_by_code = {m.code: m for m in db.query(MenuItem).all()}
        diseases_seed = [
            (
                "Diabetes (Type 2)",
                "high",
                "Manage glycemic load by avoiding refined sugars and high-carb sweet items.",
                "Refined Sugar, Honey, Sweet Syrups, Chocolate Fudge",
                "Prefer grilled proteins, tandoor paneer, and unsweetened beverages.",
                [("STAR-01", "recommended"), ("BEV-01", "recommended"), ("DES-01", "restricted"), ("BEV-02", "restricted")],
            ),
            (
                "Hypertension (High BP)",
                "moderate",
                "Low-sodium meal preparation recommended to control blood pressure.",
                "Excess Salt, Heavy Salted Butter, Pickles",
                "Request light-salt tandoori dishes and fresh lime infusions.",
                [("STAR-01", "recommended"), ("BEV-02", "recommended"), ("MAIN-01", "restricted")],
            ),
            (
                "Lactose Intolerance",
                "moderate",
                "Avoid dairy-heavy gravies, cream, paneer, and milk-based desserts.",
                "Milk, Cream, Paneer, Butter, Cheese, Gelato",
                "Choose dairy-free beverages or request oil-based preparation.",
                [("BEV-02", "recommended"), ("MAIN-03", "restricted"), ("DES-01", "restricted")],
            ),
        ]
        for dname, sev, desc, avoid, rec, rules in diseases_seed:
            dis = Disease(
                name=dname,
                severity_level=sev,
                description=desc,
                avoid_ingredients=avoid,
                recommended_notes=rec,
                is_active=True,
            )
            db.add(dis)
            db.flush()
            for code, rtype in rules:
                if code in menu_by_code:
                    db.add(
                        DiseaseMenuRule(
                            disease_id=dis.id,
                            menu_item_id=menu_by_code[code].id,
                            rule_type=rtype,
                        )
                    )

    # 8. Seed Ingredients for Inventory
    ingredients_seed = [
        ("Fresh Paneer", "kg", 25.0, 5.0, 32000),
        ("Amul Butter", "kg", 40.0, 10.0, 48000),
        ("Heavy Cream", "ltr", 30.0, 8.0, 22000),
        ("Basmati Rice", "kg", 100.0, 20.0, 11000),
        ("Fresh Chicken", "kg", 35.0, 10.0, 24000),
        ("Coffee Beans", "kg", 15.0, 3.0, 85000),
        ("Milk", "ltr", 50.0, 15.0, 6500)
    ]
    for iname, unit, qty, reorder, cost in ingredients_seed:
        ing = db.query(Ingredient).filter(Ingredient.name == iname).first()
        if not ing:
            ing = Ingredient(name=iname, unit=unit, current_stock_quantity=qty, reorder_level=reorder, cost_per_unit_paise=cost)
            db.add(ing)

    # 9. Seed Sample Customer
    cust = db.query(Customer).filter(Customer.phone == "9811122233").first()
    if not cust:
        cust = Customer(
            name="Aditya Singhal",
            phone="9811122233",
            email="aditya.singhal@corp.com",
            customer_type="corporate",
            id_proof_type="Aadhaar",
            id_proof_number="XXXX-XXXX-1234"
        )
        db.add(cust)

    db.commit()
    print("Database initialization and master data seeding completed successfully.")

if __name__ == "__main__":
    from backend.app.database.session import SessionLocal
    db = SessionLocal()
    try:
        init_db(db)
    finally:
        db.close()
