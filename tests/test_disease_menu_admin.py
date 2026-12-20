from tests.conftest import get_auth_token


def test_non_admin_cannot_manage_diseases_or_menu(client):
    waiter_token = get_auth_token(client, "waiter1", "waiter123")
    headers = {"Authorization": f"Bearer {waiter_token}"}

    # Waiter can view seeded diseases
    list_res = client.get("/api/v1/diseases/", headers=headers)
    assert list_res.status_code == 200
    assert len(list_res.json()) >= 1

    # Waiter cannot create a disease
    create_res = client.post(
        "/api/v1/diseases/",
        json={"name": "Celiac Test", "severity_level": "high"},
        headers=headers,
    )
    assert create_res.status_code == 403

    # Waiter cannot create a menu item
    cats = client.get("/api/v1/menu/categories", headers=headers).json()
    stations = client.get("/api/v1/kitchen/stations", headers=headers).json()
    menu_res = client.post(
        "/api/v1/menu/items",
        json={
            "category_id": cats[0]["id"],
            "kitchen_station_id": stations[0]["id"],
            "name": "Unauthorized Dish",
            "code": "UNAUTH-01",
            "base_price_paise": 15000,
        },
        headers=headers,
    )
    assert menu_res.status_code == 403


def test_admin_disease_and_menu_crud_flow(client):
    admin_token = get_auth_token(client, "admin", "admin123")
    headers = {"Authorization": f"Bearer {admin_token}"}

    # 1. Admin creates a food category and a new menu item
    cat_res = client.post(
        "/api/v1/menu/categories",
        json={"name": "Diet Specials", "display_order": 99, "is_active": True},
        headers=headers,
    )
    assert cat_res.status_code == 200, cat_res.text
    category_id = cat_res.json()["id"]

    stations = client.get("/api/v1/kitchen/stations", headers=headers).json()
    station_id = stations[0]["id"]

    item_res = client.post(
        "/api/v1/menu/items",
        json={
            "category_id": category_id,
            "kitchen_station_id": station_id,
            "name": "Steamed Quinoa Bowl",
            "code": "DIET-01",
            "description": "Low-GI quinoa with grilled vegetables",
            "base_price_paise": 28000,
            "tax_rate_percent": 5.0,
            "is_veg": True,
            "is_available": True,
        },
        headers=headers,
    )
    assert item_res.status_code == 200, item_res.text
    created_item = item_res.json()
    item_id = created_item["id"]
    assert created_item["code"] == "DIET-01"

    # 2. Admin updates the menu item
    upd_item_res = client.put(
        f"/api/v1/menu/items/{item_id}",
        json={"base_price_paise": 31000, "name": "Steamed Quinoa & Herb Bowl"},
        headers=headers,
    )
    assert upd_item_res.status_code == 200, upd_item_res.text
    assert upd_item_res.json()["base_price_paise"] == 31000
    assert upd_item_res.json()["name"] == "Steamed Quinoa & Herb Bowl"

    # 3. Admin adds a disease profile
    dis_res = client.post(
        "/api/v1/diseases/",
        json={
            "name": "Celiac Disease",
            "severity_level": "critical",
            "description": "Strict gluten-free diet required.",
            "avoid_ingredients": "Wheat, Maida, Barley, Rye",
            "recommended_notes": "Use dedicated gluten-free prep surface.",
            "is_active": True,
        },
        headers=headers,
    )
    assert dis_res.status_code == 200, dis_res.text
    disease = dis_res.json()
    disease_id = disease["id"]
    assert disease["name"] == "Celiac Disease"

    # Duplicate disease name is rejected
    dup_res = client.post(
        "/api/v1/diseases/",
        json={"name": "celiac disease", "severity_level": "high"},
        headers=headers,
    )
    assert dup_res.status_code == 400

    # 4. Admin maps menu rules for the disease
    all_items = client.get("/api/v1/menu/items", headers=headers).json()
    naan_item = next((i for i in all_items if i["code"] == "BRD-01"), None)
    assert naan_item is not None

    rules_res = client.put(
        f"/api/v1/diseases/{disease_id}/menu-rules",
        json={
            "rules": [
                {"menu_item_id": item_id, "rule_type": "recommended", "notes": "100% gluten-free"},
                {"menu_item_id": naan_item["id"], "rule_type": "restricted", "notes": "Contains refined wheat"},
            ]
        },
        headers=headers,
    )
    assert rules_res.status_code == 200, rules_res.text
    rules = rules_res.json()["menu_rules"]
    assert len(rules) == 2
    quinoa_rule = next(r for r in rules if r["menu_item_id"] == item_id)
    assert quinoa_rule["rule_type"] == "recommended"
    assert quinoa_rule["base_price_paise"] == 31000
    assert quinoa_rule["category_name"] == "Diet Specials"
    assert quinoa_rule["is_veg"] is True
    assert quinoa_rule["is_available"] is True
    assert any(r["menu_item_id"] == naan_item["id"] and r["rule_type"] == "restricted" for r in rules)

    # Verify menu items now expose disease_tags
    refreshed_items = client.get("/api/v1/menu/items", headers=headers).json()
    quinoa = next(i for i in refreshed_items if i["id"] == item_id)
    assert any(t["disease_name"] == "Celiac Disease" and t["rule_type"] == "recommended" for t in quinoa["disease_tags"])

    # 5. Admin updates the disease profile
    upd_dis_res = client.put(
        f"/api/v1/diseases/{disease_id}",
        json={"severity_level": "high", "is_active": True},
        headers=headers,
    )
    assert upd_dis_res.status_code == 200
    assert upd_dis_res.json()["severity_level"] == "high"

    # 6. Admin deletes the disease and unreferenced menu item
    del_dis_res = client.delete(f"/api/v1/diseases/{disease_id}", headers=headers)
    assert del_dis_res.status_code == 200

    del_item_res = client.delete(f"/api/v1/menu/items/{item_id}", headers=headers)
    assert del_item_res.status_code == 200
