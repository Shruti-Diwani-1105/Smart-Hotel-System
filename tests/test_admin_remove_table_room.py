from tests.conftest import get_auth_token


def test_admin_can_remove_table_and_blocks_occupied_or_non_admin(client):
    admin_token = get_auth_token(client, "admin", "admin123")
    waiter_token = get_auth_token(client, "waiter1", "waiter123")
    admin_headers = {"Authorization": f"Bearer {admin_token}"}
    waiter_headers = {"Authorization": f"Bearer {waiter_token}"}

    # Create a table
    create_res = client.post(
        "/api/v1/tables/",
        json={"table_number": "T-DEL-1", "seating_capacity": 4, "category": "indoor"},
        headers=admin_headers,
    )
    assert create_res.status_code == 200, create_res.text
    table_id = create_res.json()["id"]

    # Non-admin cannot delete
    forbidden_res = client.delete(f"/api/v1/tables/{table_id}", headers=waiter_headers)
    assert forbidden_res.status_code == 403

    # Occupied table cannot be deleted
    patch_res = client.patch(
        f"/api/v1/tables/{table_id}/status?status=occupied",
        headers=admin_headers,
    )
    assert patch_res.status_code == 200
    occupied_del = client.delete(f"/api/v1/tables/{table_id}", headers=admin_headers)
    assert occupied_del.status_code == 409

    # Mark available again and delete
    client.patch(f"/api/v1/tables/{table_id}/status?status=available", headers=admin_headers)
    del_res = client.delete(f"/api/v1/tables/{table_id}", headers=admin_headers)
    assert del_res.status_code == 200, del_res.text

    # Verify table is gone
    tables = client.get("/api/v1/tables/").json()
    assert all(t["id"] != table_id for t in tables)


def test_admin_can_remove_room_and_blocks_occupied_or_non_admin(client):
    admin_token = get_auth_token(client, "admin", "admin123")
    waiter_token = get_auth_token(client, "waiter1", "waiter123")
    admin_headers = {"Authorization": f"Bearer {admin_token}"}
    non_admin_headers = {"Authorization": f"Bearer {waiter_token}"}

    categories = client.get("/api/v1/rooms/categories").json()
    assert categories
    category_id = categories[0]["id"]

    # Create a room
    create_res = client.post(
        "/api/v1/rooms/",
        json={"room_number": "999", "floor": 9, "category_id": category_id, "status": "available"},
        headers=admin_headers,
    )
    assert create_res.status_code == 200, create_res.text
    room_id = create_res.json()["id"]

    # Non-admin cannot delete
    forbidden_res = client.delete(f"/api/v1/rooms/{room_id}", headers=non_admin_headers)
    assert forbidden_res.status_code == 403

    # Occupied room cannot be deleted
    patch_res = client.patch(
        f"/api/v1/rooms/{room_id}/status",
        json={"status": "occupied"},
        headers=admin_headers,
    )
    assert patch_res.status_code == 200
    occupied_del = client.delete(f"/api/v1/rooms/{room_id}", headers=admin_headers)
    assert occupied_del.status_code == 409

    # Mark available again and delete
    client.patch(
        f"/api/v1/rooms/{room_id}/status",
        json={"status": "available"},
        headers=admin_headers,
    )
    del_res = client.delete(f"/api/v1/rooms/{room_id}", headers=admin_headers)
    assert del_res.status_code == 200, del_res.text

    # Verify room is gone
    rooms = client.get("/api/v1/rooms/").json()
    assert all(r["id"] != room_id for r in rooms)


def test_frontend_remove_table_and_room_assets_served(client):
    app_js = client.get("/js/app.js")
    assert app_js.status_code == 200
    assert "confirmRemoveTable" in app_js.text
    assert "confirmRemoveRoom" in app_js.text

    api_js = client.get("/js/api.js")
    assert api_js.status_code == 200
    assert "deleteTable" in api_js.text
    assert "deleteRoom" in api_js.text
