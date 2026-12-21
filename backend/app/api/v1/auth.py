from datetime import datetime, timedelta, timezone
from email.message import EmailMessage
import hashlib
import hmac
import secrets
import smtplib
from typing import List, Optional
from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import func
from sqlalchemy.orm import Session, joinedload
from backend.app.config import settings
from backend.app.database.session import get_db
from backend.app.models.user import User, Role, PasswordResetToken
from backend.app.schemas.auth import (
    Token,
    TokenRefreshRequest,
    LoginRequest,
    RegisterRequest,
    UserResponse,
    ForgotPasswordRequest,
    ForgotPasswordResponse,
    VerifyResetOtpRequest,
    VerifyResetOtpResponse,
    ResetPasswordRequest,
    ResetPasswordResponse,
)
from backend.app.auth.security import get_password_hash, verify_password, create_access_token, create_refresh_token, decode_token
from backend.app.api.deps import get_current_user, RequireRoles

router = APIRouter(prefix="/auth", tags=["Authentication"])

@router.post("/register", response_model=Token, status_code=status.HTTP_201_CREATED)
def register(payload: RegisterRequest, db: Session = Depends(get_db)):
    existing_username = db.query(User).filter(
        func.lower(User.username) == payload.username.lower()
    ).first()
    if existing_username:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Username is already taken",
        )

    existing_email = db.query(User).filter(
        func.lower(User.email) == payload.email.lower()
    ).first()
    if existing_email:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Email address is already registered",
        )

    role = db.query(Role).filter(func.lower(Role.name) == payload.role_name.lower()).first()
    if not role:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Role '{payload.role_name}' does not exist",
        )

    user = User(
        username=payload.username,
        email=payload.email,
        hashed_password=get_password_hash(payload.password),
        full_name=payload.full_name,
        phone=payload.phone,
        is_active=True,
        role_id=role.id,
    )
    db.add(user)
    db.commit()
    db.refresh(user)

    role_name = role.name
    access_token = create_access_token(subject=user.id, role=role_name)
    refresh_token = create_refresh_token(subject=user.id, role=role_name)

    return Token(
        access_token=access_token,
        refresh_token=refresh_token,
        role=role_name,
        user_id=user.id,
        username=user.username,
        full_name=user.full_name,
    )

MAX_RESET_ATTEMPTS = 5


def _utc_now_naive() -> datetime:
    return datetime.now(timezone.utc).replace(tzinfo=None)


def _find_user_by_identifier(db: Session, identifier: str) -> Optional[User]:
    cleaned = identifier.strip()
    return db.query(User).filter(
        (User.username == cleaned) | (func.lower(User.email) == cleaned.lower())
    ).first()


def _hash_reset_code(user_id: str, code: str) -> str:
    payload = f"{user_id}:{code}".encode("utf-8")
    key = settings.SECRET_KEY.encode("utf-8")
    return hmac.new(key, payload, hashlib.sha256).hexdigest()


def _is_smtp_configured() -> bool:
    return bool(settings.SMTP_HOST and settings.SMTP_USER and settings.SMTP_PASSWORD)


def _send_reset_email(recipient_email: str, full_name: str, code: str, expire_minutes: int) -> None:
    msg = EmailMessage()
    msg["Subject"] = f"{settings.BUSINESS_NAME} - Password Reset OTP"
    msg["From"] = settings.SMTP_FROM_EMAIL or settings.SMTP_USER
    msg["To"] = recipient_email
    msg.set_content(
        f"Hello {full_name},\n\n"
        f"Your password reset OTP code is: {code}\n\n"
        f"This code expires in {expire_minutes} minutes. "
        f"If you did not request a password reset, you can safely ignore this email.\n"
    )
    msg.add_alternative(
        f"""
        <div style="font-family:Segoe UI,Arial,sans-serif;max-width:480px;margin:0 auto;padding:24px;border:1px solid #E2E8F0;border-radius:10px;color:#0F172A;">
          <h2 style="margin:0 0 8px;color:#172B4D;">Password Reset OTP</h2>
          <p style="margin:0 0 16px;color:#475569;font-size:14px;">Hello {full_name},</p>
          <p style="margin:0 0 16px;color:#475569;font-size:14px;">
            Use the verification code below to reset your {settings.BUSINESS_NAME} password:
          </p>
          <div style="background:#EFF6FF;border:1px solid #BFDBFE;border-radius:8px;padding:14px;text-align:center;font-size:26px;font-weight:700;letter-spacing:6px;color:#1E3A8A;margin-bottom:16px;">
            {code}
          </div>
          <p style="margin:0;color:#64748B;font-size:12px;">
            This OTP expires in {expire_minutes} minutes. If you did not request this, you can safely ignore this email.
          </p>
        </div>
        """,
        subtype="html",
    )
    smtp_password = (settings.SMTP_PASSWORD or "").replace(" ", "")
    with smtplib.SMTP(settings.SMTP_HOST, settings.SMTP_PORT, timeout=10) as server:
        if settings.SMTP_USE_TLS:
            server.starttls()
        server.login(settings.SMTP_USER, smtp_password)
        server.send_message(msg)


@router.post("/login", response_model=Token)
def login(payload: LoginRequest, db: Session = Depends(get_db)):
    user = _find_user_by_identifier(db, payload.username_or_email)

    if not user or not verify_password(payload.password, user.hashed_password):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Incorrect username/email or password",
            headers={"WWW-Authenticate": "Bearer"},
        )

    if not user.is_active:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="User account is deactivated. Contact administrator.",
        )

    role_name = user.role.name if user.role else "user"
    access_token = create_access_token(subject=user.id, role=role_name)
    refresh_token = create_refresh_token(subject=user.id, role=role_name)

    return Token(
        access_token=access_token,
        refresh_token=refresh_token,
        role=role_name,
        user_id=user.id,
        username=user.username,
        full_name=user.full_name,
    )

@router.post("/refresh", response_model=Token)
def refresh_token(payload: TokenRefreshRequest, db: Session = Depends(get_db)):
    decoded = decode_token(payload.refresh_token)
    if not decoded or decoded.get("type") != "refresh":
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid refresh token")

    user_id = decoded.get("sub")
    user = db.query(User).filter(User.id == user_id).first()
    if not user or not user.is_active:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="User not found or inactive")

    role_name = user.role.name if user.role else "user"
    new_access_token = create_access_token(subject=user.id, role=role_name)
    new_refresh_token = create_refresh_token(subject=user.id, role=role_name)

    return Token(
        access_token=new_access_token,
        refresh_token=new_refresh_token,
        role=role_name,
        user_id=user.id,
        username=user.username,
        full_name=user.full_name,
    )

@router.post("/forgot-password", response_model=ForgotPasswordResponse)
def forgot_password(payload: ForgotPasswordRequest, db: Session = Depends(get_db)):
    user = _find_user_by_identifier(db, payload.email_or_username)
    expire_minutes = max(1, settings.PASSWORD_RESET_EXPIRE_MINUTES)
    smtp_enabled = _is_smtp_configured()
    delivery_mode = "email" if smtp_enabled else "local"

    if not user:
        return ForgotPasswordResponse(
            message="If an account matches that email or username, a reset code has been generated.",
            delivery_mode=delivery_mode,
            expires_in_minutes=expire_minutes,
            reset_code=None,
        )

    if not user.is_active:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="User account is deactivated. Contact administrator.",
        )

    now = _utc_now_naive()
    # Invalidate any prior unused tokens for this user
    db.query(PasswordResetToken).filter(
        PasswordResetToken.user_id == user.id,
        PasswordResetToken.used_at.is_(None),
    ).update({"used_at": now}, synchronize_session=False)

    code = f"{secrets.randbelow(1_000_000):06d}"
    reset_token = PasswordResetToken(
        user_id=user.id,
        code_hash=_hash_reset_code(user.id, code),
        expires_at=now + timedelta(minutes=expire_minutes),
        created_at=now,
        updated_at=now,
    )
    db.add(reset_token)
    db.commit()

    if smtp_enabled:
        try:
            _send_reset_email(user.email, user.full_name, code, expire_minutes)
        except Exception as exc:
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail="Failed to send password reset email. Please contact administrator.",
            ) from exc
        return ForgotPasswordResponse(
            message="A 6-digit verification code has been sent to your registered email address.",
            delivery_mode="email",
            expires_in_minutes=expire_minutes,
            reset_code=None,
        )

    return ForgotPasswordResponse(
        message="Email delivery is not configured on this terminal. Use the verification code below to reset your password.",
        delivery_mode="local",
        expires_in_minutes=expire_minutes,
        reset_code=code,
    )


def _validate_reset_token(db: Session, identifier: str, code: str) -> tuple[User, PasswordResetToken]:
    user = _find_user_by_identifier(db, identifier)
    if not user:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid or expired reset code",
        )

    if not user.is_active:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="User account is deactivated. Contact administrator.",
        )

    token_row = (
        db.query(PasswordResetToken)
        .filter(
            PasswordResetToken.user_id == user.id,
            PasswordResetToken.used_at.is_(None),
        )
        .order_by(PasswordResetToken.created_at.desc())
        .first()
    )
    if not token_row:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid or expired reset code",
        )

    now = _utc_now_naive()
    expires_at = token_row.expires_at
    if expires_at.tzinfo is not None:
        expires_at = expires_at.astimezone(timezone.utc).replace(tzinfo=None)

    if expires_at <= now or token_row.attempts >= MAX_RESET_ATTEMPTS:
        token_row.used_at = now
        db.commit()
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Reset code has expired or exceeded maximum attempts. Please request a new code.",
        )

    expected_hash = _hash_reset_code(user.id, code)
    if not hmac.compare_digest(token_row.code_hash, expected_hash):
        token_row.attempts += 1
        if token_row.attempts >= MAX_RESET_ATTEMPTS:
            token_row.used_at = now
        db.commit()
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid or expired reset code",
        )

    return user, token_row


@router.post("/verify-reset-otp", response_model=VerifyResetOtpResponse)
def verify_reset_otp(payload: VerifyResetOtpRequest, db: Session = Depends(get_db)):
    _validate_reset_token(db, payload.email_or_username, payload.code)
    return VerifyResetOtpResponse(
        message="OTP verified. Please enter your new password.",
        verified=True,
    )


@router.post("/reset-password", response_model=ResetPasswordResponse)
def reset_password(payload: ResetPasswordRequest, db: Session = Depends(get_db)):
    user, token_row = _validate_reset_token(db, payload.email_or_username, payload.code)
    token_row.used_at = _utc_now_naive()
    user.hashed_password = get_password_hash(payload.new_password)
    db.commit()

    return ResetPasswordResponse(
        message="Password has been reset successfully. You can now log in with your new password."
    )


@router.get("/me", response_model=UserResponse)
def get_current_user_profile(current_user: User = Depends(get_current_user)):
    return UserResponse(
        id=current_user.id,
        username=current_user.username,
        email=current_user.email,
        full_name=current_user.full_name,
        phone=current_user.phone,
        role=current_user.role.name if current_user.role else "user",
        is_active=current_user.is_active,
    )

@router.get("/users", response_model=List[UserResponse], dependencies=[Depends(RequireRoles(["admin"]))])
def list_users(db: Session = Depends(get_db)):
    users = (
        db.query(User)
        .options(joinedload(User.role))
        .order_by(User.full_name.asc())
        .all()
    )
    return [
        UserResponse(
            id=u.id,
            username=u.username,
            email=u.email,
            full_name=u.full_name,
            phone=u.phone,
            role=u.role.name if u.role else "user",
            is_active=u.is_active,
        )
        for u in users
    ]
