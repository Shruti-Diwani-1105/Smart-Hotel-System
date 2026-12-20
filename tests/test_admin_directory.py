from pathlib import Path
from tests.conftest import get_auth_token


def test_admin_can_list_users_and_customers(client):
    admin_token = get_auth_token(client, "admin", "admin123")
    headers = {"Authorization": f"Bearer {admin_token}"}

    users_res = client.get("/api/v1/auth/users", headers=headers)
    assert users_res.status_code == 200
    users = users_res.json()
    assert len(users) >= 5
    usernames = {u["username"] for u in users}
    assert {"admin", "reception", "cashier", "waiter1", "chef1"}.issubset(usernames)
    assert all("hashed_password" not in u for u in users)

    customers_res = client.get("/api/v1/reservations/customers", headers=headers)
    assert customers_res.status_code == 200
    customers = customers_res.json()
    assert isinstance(customers, list)
    assert len(customers) >= 1
    assert {"id", "name", "phone", "customer_type", "outstanding_balance_paise"}.issubset(customers[0].keys())


def test_non_admin_forbidden_from_directory_endpoints(client):
    assert client.get("/api/v1/auth/users").status_code == 401
    assert client.get("/api/v1/reservations/customers").status_code == 401

    for username, password in [
        ("reception", "hotel123"),
        ("cashier", "cash123"),
        ("waiter1", "waiter123"),
        ("chef1", "chef123"),
    ]:
        token = get_auth_token(client, username, password)
        headers = {"Authorization": f"Bearer {token}"}
        assert client.get("/api/v1/auth/users", headers=headers).status_code == 403
        assert client.get("/api/v1/reservations/customers", headers=headers).status_code == 403


def test_admin_panel_serves_users_and_customers_view():
    root = Path(__file__).resolve().parent.parent
    api_js = (root / "desktop" / "frontend" / "js" / "api.js").read_text(encoding="utf-8")
    app_js = (root / "desktop" / "frontend" / "js" / "app.js").read_text(encoding="utf-8")

    assert "getUsers()" in api_js
    assert '"/auth/users"' in api_js
    assert "getCustomers()" in api_js
    assert '"/reservations/customers"' in api_js

    assert "users-customers" in app_js
    assert "renderUsersCustomersView" in app_js
    assert "renderUsersCustomersTables" in app_js
