"""
PyInstaller packaging script for Smart Hotel System (Windows 10/11 only).
Builds a standalone Windows EXE / directory bundle (--onedir recommended for QtWebEngine).
"""

from __future__ import annotations

import argparse
import subprocess
import sys
from pathlib import Path
from typing import List, Optional

APP_NAME = "Smart Hotel System"
PROJECT_ROOT = Path(__file__).resolve().parent.parent
MAIN_FILE = PROJECT_ROOT / "desktop" / "main.py"
FRONTEND_DIR = PROJECT_ROOT / "desktop" / "frontend"
ASSETS_DIR = PROJECT_ROOT / "desktop" / "assets"

HIDDEN_IMPORTS = [
    "backend.app.main",
    "uvicorn.logging",
    "uvicorn.loops.auto",
    "uvicorn.loops.asyncio",
    "uvicorn.protocols.http.auto",
    "uvicorn.protocols.http.h11_impl",
    "uvicorn.protocols.websockets.auto",
    "uvicorn.protocols.websockets.websockets_impl",
    "uvicorn.lifespan.on",
    "uvicorn.lifespan.off",
    "sqlalchemy.dialects.sqlite",
    "sqlalchemy.dialects.postgresql",
    "sqlalchemy.sql.default_comparator",
    "psycopg2",
    "bcrypt",
    "jwt",
    "multipart",
    "pydantic_settings",
    "email.mime.text",
    "email.mime.multipart",
    "PySide6.QtPrintSupport",
    "PySide6.QtWebEngineWidgets",
    "PySide6.QtWebEngineCore",
]


def build_pyinstaller_command(
    platform_name: Optional[str] = None,
    onefile: bool = False,
    python_executable: Optional[str] = None,
) -> List[str]:
    """Build the Windows PyInstaller CLI command."""
    plat = platform_name or sys.platform
    if not plat.startswith("win"):
        raise RuntimeError(f"Windows-only build script cannot target platform: {plat}")

    py_exe = python_executable or sys.executable
    icon_file = ASSETS_DIR / "app_icon.ico"

    cmd: List[str] = [
        py_exe,
        "-m",
        "PyInstaller",
        "--name",
        APP_NAME,
        "--windowed",
        "--noconfirm",
        "--clean",
        "--specpath",
        str(PROJECT_ROOT / "build"),
        "--paths",
        str(PROJECT_ROOT),
        f"--add-data={FRONTEND_DIR};desktop/frontend",
        f"--add-data={ASSETS_DIR};desktop/assets",
        "--collect-submodules",
        "backend",
    ]

    if onefile:
        cmd.append("--onefile")

    if icon_file.is_file():
        cmd.extend(["--icon", str(icon_file)])

    for mod in HIDDEN_IMPORTS:
        cmd.extend(["--hidden-import", mod])

    cmd.append(str(MAIN_FILE))
    return cmd


def build(onefile: bool = False) -> None:
    if not sys.platform.startswith("win"):
        raise RuntimeError(f"Smart Hotel System Windows build must be run on Windows (got {sys.platform}).")

    if hasattr(sys.stdout, "reconfigure"):
        try:
            sys.stdout.reconfigure(encoding="utf-8", errors="replace")
        except Exception:
            pass

    print(f"Building Windows Desktop Application from: {MAIN_FILE}")
    cmd = build_pyinstaller_command(onefile=onefile)
    print("Executing:", " ".join(cmd))
    subprocess.run(cmd, cwd=PROJECT_ROOT, check=True)

    output_target = (
        PROJECT_ROOT / "dist" / f"{APP_NAME}.exe"
        if onefile
        else PROJECT_ROOT / "dist" / APP_NAME
    )
    print(f"\nBuild complete. Output generated in: {output_target}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Package Smart Hotel System Windows Desktop Application")
    parser.add_argument("--onefile", action="store_true", help="Build single-file executable (slower startup on Windows)")
    args = parser.parse_args()
    build(onefile=args.onefile)
