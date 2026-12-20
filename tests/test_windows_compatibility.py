import os
import socket
import sys
from pathlib import Path

import pytest

from backend.app.main import _resolve_frontend_dir
from desktop import app_paths, main as desktop_main
from scripts.build_desktop import build_pyinstaller_command
from scripts.package_for_windows import create_windows_zip, inspect_zip_for_windows, validate_windows_relpath


def test_windows_user_data_dir_and_sqlite_url(tmp_path):
    local_app_data = tmp_path / "AppData" / "Local"
    data_dir = app_paths.get_user_data_dir(
        platform_name="win32",
        env={"LOCALAPPDATA": str(local_app_data)},
    )
    assert data_dir == local_app_data / app_paths.APP_DIR_NAME
    assert data_dir.is_dir()

    sqlite_url = app_paths.build_sqlite_url(data_dir / "smart_hotel.db")
    assert sqlite_url.startswith("sqlite:///")
    assert "\\" not in sqlite_url
    assert sqlite_url.endswith("/SmartHotelSystem/smart_hotel.db")


def test_windows_only_guards_reject_non_windows():
    with pytest.raises(RuntimeError):
        app_paths.get_user_data_dir(platform_name="darwin")
    with pytest.raises(RuntimeError):
        app_paths.get_user_data_dir(platform_name="linux")
    with pytest.raises(RuntimeError):
        build_pyinstaller_command(platform_name="darwin", python_executable="python")


def test_frozen_bundle_frontend_and_asset_resolution(tmp_path, monkeypatch):
    bundle_dir = tmp_path / "_internal"
    (bundle_dir / "desktop" / "frontend").mkdir(parents=True)
    (bundle_dir / "desktop" / "assets").mkdir(parents=True)

    monkeypatch.setattr(sys, "frozen", True, raising=False)
    monkeypatch.setattr(sys, "_MEIPASS", str(bundle_dir), raising=False)

    assert app_paths.get_frontend_dir() == bundle_dir / "desktop" / "frontend"
    assert app_paths.get_assets_dir() == bundle_dir / "desktop" / "assets"
    assert _resolve_frontend_dir() == bundle_dir / "desktop" / "frontend"


def test_frozen_configure_desktop_environment_sets_writable_db(tmp_path, monkeypatch):
    local_app_data = tmp_path / "AppData" / "Local"
    exe_dir = tmp_path / "Program Files" / "Smart Hotel System"
    exe_dir.mkdir(parents=True)

    monkeypatch.setattr(sys, "frozen", True, raising=False)
    monkeypatch.setattr(sys, "executable", str(exe_dir / "Smart Hotel System.exe"), raising=False)
    monkeypatch.setenv("LOCALAPPDATA", str(local_app_data))
    monkeypatch.delenv("DATABASE_URL", raising=False)
    monkeypatch.setattr(sys, "platform", "win32", raising=False)

    data_dir = app_paths.configure_desktop_environment()
    assert data_dir == local_app_data / app_paths.APP_DIR_NAME
    assert os.environ["DATABASE_URL"] == app_paths.build_sqlite_url(data_dir / "smart_hotel.db")


def test_ensure_stdio_streams_handles_windows_windowed_none_streams(tmp_path, monkeypatch):
    log_dir = tmp_path / "logs"
    monkeypatch.setattr(sys, "stdout", None)
    monkeypatch.setattr(sys, "stderr", None)

    log_path = app_paths.ensure_stdio_streams(log_dir)
    try:
        assert log_path == log_dir / "desktop.log"
        assert sys.stdout is not None
        assert sys.stderr is not None
        # Should safely print Rupee symbol & non-ASCII text without UnicodeEncodeError
        print("Windows windowed log test: ₹1,250.00")
        assert not sys.stderr.isatty()
    finally:
        if sys.stdout is not None and not sys.stdout.closed:
            sys.stdout.close()
        if sys.stderr is not None and sys.stderr is not sys.stdout and not sys.stderr.closed:
            sys.stderr.close()

    assert "₹1,250.00" in log_path.read_text(encoding="utf-8")


def test_select_available_port_skips_occupied_port():
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as occupied:
        occupied.bind(("127.0.0.1", 0))
        occupied.listen(1)
        busy_port = occupied.getsockname()[1]

        chosen_port = desktop_main.select_available_port(preferred_port=busy_port, host="127.0.0.1")
        assert chosen_port != busy_port
        assert desktop_main.is_port_available(chosen_port, host="127.0.0.1")


def test_pyinstaller_command_for_windows():
    cmd = build_pyinstaller_command(platform_name="win32", python_executable="python.exe")
    joined = " ".join(cmd)

    assert "--windowed" in cmd
    assert "Smart Hotel System" in cmd
    assert "--collect-submodules" in cmd and "backend" in cmd
    assert any(arg.startswith("--add-data=") and ";desktop/frontend" in arg for arg in cmd)
    assert any(arg.startswith("--add-data=") and ";desktop/assets" in arg for arg in cmd)
    assert "app_icon.ico" in joined
    for required_hidden in (
        "uvicorn.loops.asyncio",
        "uvicorn.protocols.http.h11_impl",
        "uvicorn.protocols.websockets.websockets_impl",
        "sqlalchemy.dialects.sqlite",
        "PySide6.QtPrintSupport",
    ):
        assert required_hidden in cmd


def test_windows_assets_scripts_and_print_support_present():
    root = Path(__file__).resolve().parent.parent
    expected_files = [
        root / "desktop" / "assets" / "app_icon.ico",
        root / "desktop" / "assets" / "app_icon.png",
        root / "desktop" / "requirements-build.txt",
        root / "scripts" / "windows" / "setup_windows.ps1",
        root / "scripts" / "windows" / "launch_desktop.bat",
        root / "scripts" / "windows" / "launch_server.bat",
        root / "scripts" / "windows" / "build_windows_exe.ps1",
        root / "scripts" / "windows" / "installer.iss",
    ]
    for fpath in expected_files:
        assert fpath.is_file(), f"Missing Windows support file: {fpath}"

    desktop_src = (root / "desktop" / "main.py").read_text(encoding="utf-8")
    assert "QPrintDialog" in desktop_src
    assert "printRequested" in desktop_src
    assert "SetCurrentProcessExplicitAppUserModelID" in desktop_src
    assert "PassThrough" in desktop_src

    css_src = (root / "desktop" / "frontend" / "css" / "styles.css").read_text(encoding="utf-8")
    assert "@media print" in css_src
    assert "Consolas" in css_src

    spec_src = (root / "Smart Hotel System.spec").read_text(encoding="utf-8")
    assert "SPECPATH" in spec_src
    assert "C:/Users/BAPS" not in spec_src


def test_windows_zip_packager_produces_valid_archive(tmp_path):
    out_zip = tmp_path / "SmartHotelSystem-Windows.zip"
    created = create_windows_zip(output_path=out_zip)
    assert created.is_file()
    assert inspect_zip_for_windows(created) == []

    import zipfile
    with zipfile.ZipFile(created, "r") as zf:
        names = zf.namelist()
        assert any(n.endswith("/desktop/main.py") for n in names)
        assert any(n.endswith("/scripts/windows/setup_windows.ps1") for n in names)
        assert not any(".venv/" in n or "node_modules/" in n or "__MACOSX/" in n for n in names)

    assert validate_windows_relpath("SmartHotelSystem/bad:name.txt") is not None
    assert validate_windows_relpath("SmartHotelSystem/CON.txt") is not None
    assert validate_windows_relpath("SmartHotelSystem/desktop/main.py") is None
