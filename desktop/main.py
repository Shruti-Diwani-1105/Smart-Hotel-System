import json
import os
import socket
import sys
import threading
import time
import urllib.request
from pathlib import Path
from typing import Any, Dict, Optional

# Ensure project root is on sys.path when running from source
CURRENT_DIR = Path(__file__).resolve().parent
PROJECT_ROOT = CURRENT_DIR.parent
if not getattr(sys, "frozen", False) and str(PROJECT_ROOT) not in sys.path:
    sys.path.insert(0, str(PROJECT_ROOT))

from desktop.app_paths import (  # noqa: E402
    configure_desktop_environment,
    ensure_stdio_streams,
    get_assets_dir,
    get_frontend_dir,
)

FRONTEND_INDEX = get_frontend_dir() / "index.html"
APP_USER_MODEL_ID = "SmartHotelSystem.Desktop.1"


def is_our_backend_running(port: int, timeout: float = 0.8) -> bool:
    """Return True if our FastAPI backend is responding on 127.0.0.1:<port>/health."""
    try:
        with urllib.request.urlopen(f"http://127.0.0.1:{port}/health", timeout=timeout) as resp:
            if resp.status != 200:
                return False
            payload = json.loads(resp.read().decode("utf-8"))
            return payload.get("status") == "online" and payload.get("api_version") == "v1"
    except Exception:
        return False


def is_port_available(port: int, host: str = "127.0.0.1") -> bool:
    """Check whether a local TCP port can be bound on the given host."""
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        try:
            sock.bind((host, port))
            return True
        except OSError:
            return False


def select_available_port(preferred_port: int = 8000, host: str = "127.0.0.1") -> int:
    """Return preferred_port if free, otherwise scan nearby ports or fall back to an ephemeral port."""
    for candidate in [preferred_port, *range(preferred_port + 1, preferred_port + 25)]:
        if is_port_available(candidate, host=host):
            return candidate
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.bind((host, 0))
        return int(sock.getsockname()[1])


def start_backend_daemon(host: str, port: int, state: Dict[str, Any]) -> None:
    """Start local FastAPI server in a background thread for standalone desktop mode."""
    try:
        import uvicorn
        from backend.app.main import app

        uvicorn.run(
            app,
            host=host,
            port=port,
            log_level="warning",
            use_colors=False,
        )
    except Exception as exc:
        state["error"] = f"{type(exc).__name__}: {exc}"


def wait_for_server(port: int, state: Dict[str, Any], timeout: float = 15.0) -> bool:
    """Wait until backend server responds to /health check or fails with an error."""
    start_time = time.time()
    while time.time() - start_time < timeout:
        if state.get("error"):
            return False
        if is_our_backend_running(port, timeout=0.5):
            return True
        time.sleep(0.2)
    return False


def _ensure_windows_platform() -> None:
    """Enforce Windows-only execution for the desktop application."""
    if not sys.platform.startswith("win"):
        raise RuntimeError(f"Smart Hotel System Desktop supports Windows only (got platform: {sys.platform}).")


def _set_windows_app_id() -> None:
    """Register a dedicated Windows AppUserModelID so Windows 10/11 taskbar groups & icons cleanly."""
    try:
        import ctypes

        ctypes.windll.shell32.SetCurrentProcessExplicitAppUserModelID(APP_USER_MODEL_ID)
    except Exception:
        pass


def _resolve_icon_path() -> Optional[Path]:
    assets_dir = get_assets_dir()
    for path in (assets_dir / "app_icon.ico", assets_dir / "app_icon.png"):
        if path.is_file():
            return path
    return None


def main() -> None:
    _ensure_windows_platform()
    # Prepare writable data dir, .env, DB path, and UTF-8 stdio (crucial for Windows --windowed EXE)
    user_data_dir = configure_desktop_environment()
    ensure_stdio_streams(user_data_dir / "logs")
    _set_windows_app_id()

    # Configure Chromium flags before QtWebEngine initialization
    existing_flags = os.environ.get("QTWEBENGINE_CHROMIUM_FLAGS", "").strip()
    required_flags = ["--autoplay-policy=no-user-gesture-required"]
    merged_flags = existing_flags.split() if existing_flags else []
    for flag in required_flags:
        if flag not in merged_flags:
            merged_flags.append(flag)
    os.environ["QTWEBENGINE_CHROMIUM_FLAGS"] = " ".join(merged_flags)

    # Determine bind host & port (listen on 0.0.0.0 by default so mobile apps can connect automatically)
    local_only = "--local-only" in sys.argv or os.environ.get("SMART_HOTEL_LAN", "").lower() in ("0", "false", "no")
    bind_host = "127.0.0.1" if local_only else os.environ.get("SMART_HOTEL_HOST", "0.0.0.0")
    try:
        preferred_port = int(os.environ.get("SMART_HOTEL_PORT") or os.environ.get("PORT") or 8000)
    except ValueError:
        preferred_port = 8000

    # 1. Reuse existing local server daemon if ours is already running; otherwise start embedded server
    server_state: Dict[str, Any] = {"error": None}
    active_port = preferred_port
    if is_our_backend_running(preferred_port):
        print(f"Connected to existing local server daemon on port {preferred_port}.")
    else:
        active_port = select_available_port(preferred_port, host=bind_host)
        if active_port != preferred_port:
            print(f"Port {preferred_port} is busy; using available local port {active_port}.")
        print(f"Starting embedded local FastAPI server daemon on {bind_host}:{active_port}...")
        bg_thread = threading.Thread(
            target=start_backend_daemon,
            args=(bind_host, active_port, server_state),
            daemon=True,
        )
        bg_thread.start()
        if wait_for_server(active_port, server_state, timeout=15.0):
            print(f"Embedded local server daemon is ready on http://127.0.0.1:{active_port}.")
        else:
            print(f"Warning: Embedded local server daemon failed or timed out: {server_state.get('error')}")

    # 2. Launch PySide6 GUI with QtWebEngine
    from PySide6.QtCore import Qt, QTimer, QUrl
    from PySide6.QtGui import QIcon
    from PySide6.QtPrintSupport import QPrintDialog, QPrinter
    from PySide6.QtWebEngineCore import QWebEnginePage, QWebEngineProfile, QWebEngineSettings
    from PySide6.QtWebEngineWidgets import QWebEngineView
    from PySide6.QtWidgets import QApplication, QMainWindow, QMessageBox

    QApplication.setHighDpiScaleFactorRoundingPolicy(
        Qt.HighDpiScaleFactorRoundingPolicy.PassThrough
    )
    QApplication.setAttribute(Qt.ApplicationAttribute.AA_ShareOpenGLContexts, True)

    qt_args = [arg for arg in sys.argv if arg not in ("--lan", "--local-only")]
    app = QApplication(qt_args)
    app.setApplicationName("Smart Hotel System")
    app.setOrganizationName("Smart Hotel System")

    icon_path = _resolve_icon_path()
    app_icon = QIcon(str(icon_path)) if icon_path else QIcon()
    if not app_icon.isNull():
        app.setWindowIcon(app_icon)

    if server_state.get("error"):
        QMessageBox.critical(
            None,
            "Startup Error - Smart Hotel System",
            "The local application server failed to start.\n\n"
            f"Details: {server_state['error']}\n\n"
            f"Check your configuration or logs at:\n{user_data_dir / 'logs'}",
        )
        sys.exit(1)

    window = QMainWindow()
    window.setWindowTitle("Smart Hotel & Restaurant Management System - Enterprise Terminal")
    if not app_icon.isNull():
        window.setWindowIcon(app_icon)
    window.resize(1366, 850)
    window.setMinimumSize(1024, 680)

    # Persistent WebEngine profile inside writable OS user data dir (safe under Windows Program Files)
    storage_dir = user_data_dir / "webengine_profile"
    storage_dir.mkdir(parents=True, exist_ok=True)
    profile = QWebEngineProfile("SmartHotelSystemSession", app)
    profile.setPersistentStoragePath(str(storage_dir))
    profile.setHttpCacheType(QWebEngineProfile.HttpCacheType.MemoryHttpCache)
    profile.setPersistentCookiesPolicy(QWebEngineProfile.PersistentCookiesPolicy.ForcePersistentCookies)

    browser = QWebEngineView()
    page = QWebEnginePage(profile, browser)
    browser.setPage(page)
    settings = browser.settings()
    settings.setAttribute(QWebEngineSettings.WebAttribute.LocalContentCanAccessRemoteUrls, True)
    settings.setAttribute(QWebEngineSettings.WebAttribute.LocalContentCanAccessFileUrls, True)
    settings.setAttribute(QWebEngineSettings.WebAttribute.LocalStorageEnabled, True)
    settings.setAttribute(QWebEngineSettings.WebAttribute.JavascriptEnabled, True)

    # Native OS print dialog integration for window.print() (Windows printers, thermal POS, Save as PDF)
    active_printers = []

    def on_print_requested() -> None:
        printer = QPrinter(QPrinter.PrinterMode.HighResolution)
        dialog = QPrintDialog(printer, window)
        dialog.setWindowTitle("Print Receipt / Document")
        if dialog.exec() == QPrintDialog.DialogCode.Accepted:
            active_printers.append(printer)
            browser.print(printer)

    def on_print_finished(_ok: bool) -> None:
        if active_printers:
            active_printers.pop(0)

    browser.printRequested.connect(on_print_requested)
    browser.printFinished.connect(on_print_finished)

    # Load through local HTTP daemon for same-origin security context
    target_url = QUrl(f"http://127.0.0.1:{active_port}/?v={int(time.time())}")

    retry_state = {"retried": False}

    def on_load_finished(ok: bool) -> None:
        if not ok and not retry_state["retried"]:
            retry_state["retried"] = True
            QTimer.singleShot(1000, lambda: browser.setUrl(target_url))

    browser.loadFinished.connect(on_load_finished)
    browser.setUrl(target_url)

    window.setCentralWidget(browser)
    window.show()

    print(f"Desktop GUI window opened successfully, loading: {target_url.toString()}")
    sys.exit(app.exec())


if __name__ == "__main__":
    main()
