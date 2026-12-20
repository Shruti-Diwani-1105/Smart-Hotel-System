import pytest


@pytest.mark.parametrize(
    "bad_password,missing_label",
    [
        ("Abc1234", "8+ chars"),
        ("abcd1234", "Uppercase"),
        ("ABCD1234", "Lowercase"),
        ("Abcdefgh", "Number"),
    ],
)
def test_register_rejects_weak_passwords(client, bad_password, missing_label):
    payload = {
        "full_name": "Test User",
        "username": f"weak_{missing_label.lower().replace('+', '').replace(' ', '_')}",
        "email": f"weak_{missing_label.lower().replace('+', '').replace(' ', '_')}@gmail.com",
        "password": bad_password,
        "role_name": "receptionist",
    }
    res = client.post("/api/v1/auth/register", json=payload)
    assert res.status_code == 422, res.text
    assert missing_label in res.text


def test_register_success_and_login(client):
    payload = {
        "full_name": "Priya Sharma",
        "username": "priya_sharma",
        "email": "Priya.Sharma@Gmail.com",
        "phone": "9876543210",
        "role_name": "receptionist",
        "password": "Password1",
    }
    res = client.post("/api/v1/auth/register", json=payload)
    assert res.status_code == 201, res.text
    data = res.json()
    assert data["username"] == "priya_sharma"
    assert data["full_name"] == "Priya Sharma"
    assert data["role"] == "receptionist"
    assert data["access_token"]

    # Verify /auth/me works with returned token
    me_res = client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {data['access_token']}"})
    assert me_res.status_code == 200
    me_data = me_res.json()
    assert me_data["email"] == "priya.sharma@gmail.com"

    # Verify logging in with the newly registered email (case-insensitive) works
    login_res = client.post(
        "/api/v1/auth/login",
        json={"username_or_email": "Priya.Sharma@Gmail.com", "password": "Password1"},
    )
    assert login_res.status_code == 200


def test_register_duplicate_username_and_email(client):
    dup_username = {
        "full_name": "Another User",
        "username": "priya_sharma",
        "email": "unique_user@gmail.com",
        "role_name": "cashier",
        "password": "Password1",
    }
    res1 = client.post("/api/v1/auth/register", json=dup_username)
    assert res1.status_code == 409

    dup_email = {
        "full_name": "Another User",
        "username": "unique_priya_2",
        "email": "priya.sharma@gmail.com",
        "role_name": "cashier",
        "password": "Password1",
    }
    res2 = client.post("/api/v1/auth/register", json=dup_email)
    assert res2.status_code == 409


def test_register_rejects_privileged_roles(client):
    for role in ("admin", "owner", "manager"):
        res = client.post(
            "/api/v1/auth/register",
            json={
                "full_name": "Privileged Attempt",
                "username": f"priv_{role}",
                "email": f"priv_{role}@gmail.com",
                "role_name": role,
                "password": "Password1",
            },
        )
        assert res.status_code == 422, res.text


def test_frontend_register_assets_served(client):
    index_res = client.get("/")
    assert index_res.status_code == 200

    app_js = client.get("/js/app.js")
    assert app_js.status_code == 200
    assert "renderRegister" in app_js.text
    assert "Email Address" in app_js.text
    assert "Enter your Email" in app_js.text
    assert "Enter your Password" in app_js.text
    assert "8+ chars" in app_js.text
    assert "Uppercase" in app_js.text
    assert "Lowercase" in app_js.text
    assert "Number" in app_js.text
    assert 'value="manager"' not in app_js.text
    assert 'value="owner"' not in app_js.text
    assert "setSession" in app_js.text

    api_js = client.get("/js/api.js")
    assert api_js.status_code == 200
    assert "refreshSession" in api_js.text
    assert "refresh_token" in api_js.text

    styles_css = client.get("/css/styles.css")
    assert styles_css.status_code == 200
    assert ".password-rules" in styles_css.text


def test_persistent_login_tokens_and_refresh(client):
    from backend.app.auth.security import decode_token

    login_res = client.post(
        "/api/v1/auth/login",
        json={"username_or_email": "admin", "password": "admin123"},
    )
    assert login_res.status_code == 200
    tokens = login_res.json()
    assert tokens["access_token"]
    assert tokens["refresh_token"]

    access_payload = decode_token(tokens["access_token"])
    refresh_payload = decode_token(tokens["refresh_token"])
    assert access_payload is not None and "exp" not in access_payload
    assert refresh_payload is not None and "exp" not in refresh_payload

    refreshed = client.post(
        "/api/v1/auth/refresh",
        json={"refresh_token": tokens["refresh_token"]},
    )
    assert refreshed.status_code == 200
    assert refreshed.json()["access_token"]
