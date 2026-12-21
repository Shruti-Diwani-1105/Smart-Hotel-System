from datetime import datetime, timedelta, timezone
from unittest.mock import MagicMock, patch
from backend.app.config import settings
from backend.app.database.session import SessionLocal
from backend.app.models.user import PasswordResetToken, User


def test_forgot_password_unknown_identifier_returns_generic_response(client, monkeypatch):
    monkeypatch.setattr(settings, "SMTP_HOST", None)
    res = client.post(
        "/api/v1/auth/forgot-password",
        json={"email_or_username": "nobody_here@example.com"},
    )
    assert res.status_code == 200, res.text
    data = res.json()
    assert data["delivery_mode"] == "local"
    assert data["reset_code"] is None


def test_forgot_and_reset_password_full_flow(client, monkeypatch):
    monkeypatch.setattr(settings, "SMTP_HOST", None)
    # Register a user to test reset flow
    reg_res = client.post(
        "/api/v1/auth/register",
        json={
            "full_name": "Reset Tester",
            "username": "reset_tester",
            "email": "reset.tester@example.com",
            "role_name": "cashier",
            "password": "OldPassword1",
        },
    )
    assert reg_res.status_code == 201, reg_res.text

    # 1. Request reset code using email (case-insensitive)
    forgot_res = client.post(
        "/api/v1/auth/forgot-password",
        json={"email_or_username": "Reset.Tester@Example.com"},
    )
    assert forgot_res.status_code == 200, forgot_res.text
    forgot_data = forgot_res.json()
    assert forgot_data["delivery_mode"] == "local"
    code = forgot_data["reset_code"]
    assert code is not None and len(code) == 6 and code.isdigit()

    # 2. Verify OTP step: wrong code is rejected
    wrong_verify = client.post(
        "/api/v1/auth/verify-reset-otp",
        json={
            "email_or_username": "reset.tester@example.com",
            "code": "000000" if code != "000000" else "999999",
        },
    )
    assert wrong_verify.status_code == 400

    # 3. Verify OTP step: valid code succeeds without consuming the token
    verify_res = client.post(
        "/api/v1/auth/verify-reset-otp",
        json={
            "email_or_username": "reset.tester@example.com",
            "code": code,
        },
    )
    assert verify_res.status_code == 200, verify_res.text
    assert verify_res.json()["verified"] is True

    # 4. Weak password is rejected
    weak_res = client.post(
        "/api/v1/auth/reset-password",
        json={
            "email_or_username": "reset_tester",
            "code": code,
            "new_password": "weak",
        },
    )
    assert weak_res.status_code == 422

    # 5. Wrong code on reset is rejected
    wrong_res = client.post(
        "/api/v1/auth/reset-password",
        json={
            "email_or_username": "reset.tester@example.com",
            "code": "000000" if code != "000000" else "999999",
            "new_password": "NewPassword1",
        },
    )
    assert wrong_res.status_code == 400

    # 6. Valid code resets password
    reset_res = client.post(
        "/api/v1/auth/reset-password",
        json={
            "email_or_username": "reset_tester",
            "code": code,
            "new_password": "NewPassword1",
        },
    )
    assert reset_res.status_code == 200, reset_res.text

    # 5. Old password fails, new password succeeds
    old_login = client.post(
        "/api/v1/auth/login",
        json={"username_or_email": "reset.tester@example.com", "password": "OldPassword1"},
    )
    assert old_login.status_code == 401

    new_login = client.post(
        "/api/v1/auth/login",
        json={"username_or_email": "reset.tester@example.com", "password": "NewPassword1"},
    )
    assert new_login.status_code == 200

    # 6. Reusing the same code fails
    reuse_res = client.post(
        "/api/v1/auth/reset-password",
        json={
            "email_or_username": "reset_tester",
            "code": code,
            "new_password": "AnotherPassword1",
        },
    )
    assert reuse_res.status_code == 400


def test_forgot_password_expired_and_max_attempts(client, monkeypatch):
    monkeypatch.setattr(settings, "SMTP_HOST", None)
    reg_res = client.post(
        "/api/v1/auth/register",
        json={
            "full_name": "Attempt Tester",
            "username": "attempt_tester",
            "email": "attempt.tester@example.com",
            "role_name": "waiter",
            "password": "Password1",
        },
    )
    assert reg_res.status_code == 201, reg_res.text

    forgot_res = client.post(
        "/api/v1/auth/forgot-password",
        json={"email_or_username": "attempt_tester"},
    )
    assert forgot_res.status_code == 200
    code = forgot_res.json()["reset_code"]
    bad_code = "000000" if code != "000000" else "999999"

    # Exhaust 5 wrong attempts
    for _ in range(5):
        res = client.post(
            "/api/v1/auth/reset-password",
            json={
                "email_or_username": "attempt_tester",
                "code": bad_code,
                "new_password": "NewPassword2",
            },
        )
        assert res.status_code == 400

    # Even the real code should now be rejected
    res_after = client.post(
        "/api/v1/auth/reset-password",
        json={
            "email_or_username": "attempt_tester",
            "code": code,
            "new_password": "NewPassword2",
        },
    )
    assert res_after.status_code == 400

    # Request a fresh code and force-expire it in DB
    forgot_res_2 = client.post(
        "/api/v1/auth/forgot-password",
        json={"email_or_username": "attempt_tester"},
    )
    code_2 = forgot_res_2.json()["reset_code"]

    db = SessionLocal()
    try:
        user = db.query(User).filter(User.username == "attempt_tester").first()
        token_row = (
            db.query(PasswordResetToken)
            .filter(PasswordResetToken.user_id == user.id, PasswordResetToken.used_at.is_(None))
            .first()
        )
        token_row.expires_at = datetime.now(timezone.utc) - timedelta(minutes=1)
        db.commit()
    finally:
        db.close()

    expired_res = client.post(
        "/api/v1/auth/reset-password",
        json={
            "email_or_username": "attempt_tester",
            "code": code_2,
            "new_password": "NewPassword2",
        },
    )
    assert expired_res.status_code == 400
    assert "expired" in expired_res.text.lower()


def test_forgot_password_sends_otp_via_smtp(client, monkeypatch):
    monkeypatch.setattr(settings, "SMTP_HOST", "smtp.gmail.com")
    monkeypatch.setattr(settings, "SMTP_PORT", 587)
    monkeypatch.setattr(settings, "SMTP_USER", "smarthotelsystem2026@gmail.com")
    monkeypatch.setattr(settings, "SMTP_PASSWORD", "atnh oxmq pjfy qema")
    monkeypatch.setattr(settings, "SMTP_FROM_EMAIL", "smarthotelsystem2026@gmail.com")
    monkeypatch.setattr(settings, "SMTP_USE_TLS", True)

    reg_res = client.post(
        "/api/v1/auth/register",
        json={
            "full_name": "SMTP Tester",
            "username": "smtp_tester",
            "email": "smtp.tester@example.com",
            "role_name": "receptionist",
            "password": "Password1",
        },
    )
    assert reg_res.status_code == 201, reg_res.text

    mock_server = MagicMock()
    mock_smtp_cls = MagicMock()
    mock_smtp_cls.return_value.__enter__.return_value = mock_server

    with patch("backend.app.api.v1.auth.smtplib.SMTP", mock_smtp_cls):
        res = client.post(
            "/api/v1/auth/forgot-password",
            json={"email_or_username": "smtp.tester@example.com"},
        )

    assert res.status_code == 200, res.text
    data = res.json()
    assert data["delivery_mode"] == "email"
    assert data["reset_code"] is None

    mock_smtp_cls.assert_called_once_with("smtp.gmail.com", 587, timeout=10)
    mock_server.starttls.assert_called_once()
    mock_server.login.assert_called_once_with("smarthotelsystem2026@gmail.com", "atnhoxmqpjfyqema")
    mock_server.send_message.assert_called_once()
    sent_msg = mock_server.send_message.call_args[0][0]
    assert sent_msg["To"] == "smtp.tester@example.com"
    assert sent_msg["From"] == "smarthotelsystem2026@gmail.com"


def test_frontend_forgot_password_assets_served(client):
    app_js = client.get("/js/app.js")
    assert app_js.status_code == 200
    assert "renderForgotPassword" in app_js.text
    assert "forgot-verify-form" in app_js.text
    assert "Verify OTP" in app_js.text
    assert "go-to-forgot-password" in app_js.text
    assert "Forgot password?" in app_js.text

    api_js = client.get("/js/api.js")
    assert api_js.status_code == 200
    assert "forgotPassword" in api_js.text
    assert "verifyResetOtp" in api_js.text
    assert "resetPassword" in api_js.text

    styles_css = client.get("/css/styles.css")
    assert styles_css.status_code == 200
    assert ".auth-reset-code-badge" in styles_css.text
