"""Windows path, environment, and stream helpers for Desktop & Backend."""

from __future__ import annotations

import os
import sys
from pathlib import Path
from typing import Optional

APP_DIR_NAME = "SmartHotelSystem"


def is_frozen() -> bool:
    """Return True when running from a PyInstaller (or similar) frozen bundle."""
    return bool(getattr(sys, "frozen", False))


def get_bundle_root() -> Path:
    """Return the root directory containing bundled read-only assets (desktop/frontend, desktop/assets)."""
    if is_frozen() and hasattr(sys, "_MEIPASS"):
        return Path(sys._MEIPASS)
    return Path(__file__).resolve().parent.parent


def get_executable_dir() -> Path:
    """Return the directory containing the running executable or project root."""
    if is_frozen():
        return Path(sys.executable).resolve().parent
    return Path(__file__).resolve().parent.parent


def get_frontend_dir() -> Path:
    """Locate desktop/frontend directory in both source and frozen Windows builds."""
    bundle_candidate = get_bundle_root() / "desktop" / "frontend"
    if bundle_candidate.exists():
        return bundle_candidate
    return Path(__file__).resolve().parent / "frontend"


def get_assets_dir() -> Path:
    """Locate desktop/assets directory in both source and frozen builds."""
    bundle_candidate = get_bundle_root() / "desktop" / "assets"
    if bundle_candidate.exists():
        return bundle_candidate
    return Path(__file__).resolve().parent / "assets"


def get_user_data_dir(platform_name: Optional[str] = None, env: Optional[dict] = None) -> Path:
    """Return the writable Windows per-user application data directory for DB, logs, and WebEngine cache."""
    plat = platform_name or sys.platform
    if not plat.startswith("win"):
        raise RuntimeError(f"Smart Hotel System Desktop supports Windows only (got platform: {plat}).")

    env_map = env if env is not None else os.environ
    base = env_map.get("LOCALAPPDATA") or env_map.get("APPDATA")
    base_path = Path(base) if base else (Path.home() / "AppData" / "Local")
    data_dir = base_path / APP_DIR_NAME
    data_dir.mkdir(parents=True, exist_ok=True)
    return data_dir


def build_sqlite_url(db_path: Path) -> str:
    """Build a SQLAlchemy-compatible SQLite URL using forward slashes (safe on Windows drive paths)."""
    return f"sqlite:///{db_path.resolve().as_posix()}"


def load_env_file_if_present(env_path: Path) -> bool:
    """Load key=value pairs from a .env file into os.environ without overwriting existing keys."""
    if not env_path.is_file():
        return False
    try:
        from dotenv import load_dotenv

        load_dotenv(dotenv_path=env_path, override=False)
        return True
    except Exception:
        # Fallback lightweight parser if python-dotenv is unavailable
        for raw_line in env_path.read_text(encoding="utf-8", errors="replace").splitlines():
            line = raw_line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, val = line.split("=", 1)
            key = key.strip()
            val = val.strip().strip('"').strip("'")
            if key and key not in os.environ:
                os.environ[key] = val
        return True


def configure_desktop_environment() -> Path:
    """
    Prepare working directory, .env, and writable DATABASE_URL before importing backend.

    In frozen Windows builds (e.g. installed under Program Files), ensures the SQLite
    database and logs live in a writable user data directory unless DATABASE_URL is configured.
    """
    data_dir = get_user_data_dir()

    if is_frozen():
        exe_dir = get_executable_dir()
        for candidate in (exe_dir / ".env", data_dir / ".env"):
            if load_env_file_if_present(candidate):
                break
        if not os.environ.get("DATABASE_URL"):
            os.environ["DATABASE_URL"] = build_sqlite_url(data_dir / "smart_hotel.db")
    else:
        project_root = get_executable_dir()
        if Path.cwd().resolve() != project_root.resolve():
            os.chdir(project_root)
        load_env_file_if_present(project_root / ".env")

    return data_dir


def ensure_stdio_streams(log_dir: Path) -> Optional[Path]:
    """
    Ensure sys.stdout and sys.stderr are valid UTF-8 streams.

    PyInstaller --windowed builds on Windows set sys.stdout and sys.stderr to None, which causes
    uvicorn's logging formatter (sys.stderr.isatty()) to crash on startup.
    """
    log_file_used: Optional[Path] = None
    needs_redirect = sys.stdout is None or sys.stderr is None

    if needs_redirect:
        log_dir.mkdir(parents=True, exist_ok=True)
        log_path = log_dir / "desktop.log"
        try:
            stream = open(log_path, "a", encoding="utf-8", buffering=1, errors="replace")
            log_file_used = log_path
        except OSError:
            stream = open(os.devnull, "w", encoding="utf-8")

        if sys.stdout is None:
            sys.stdout = stream
        if sys.stderr is None:
            sys.stderr = stream

    for stream_name in ("stdout", "stderr"):
        stream = getattr(sys, stream_name, None)
        if stream is not None and hasattr(stream, "reconfigure"):
            try:
                stream.reconfigure(encoding="utf-8", errors="replace")
            except Exception:
                pass

    return log_file_used
