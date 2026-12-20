"""
Create a clean Windows 10/11 Explorer-compatible source ZIP archive of the project.

Excludes local virtual environments (`.venv`), `node_modules`, build artifacts (`dist`, `build`),
`.env`, local SQLite files, symlinks, and validates all archive paths against Windows Explorer
length, character, and reserved device name restrictions.
"""

from __future__ import annotations

import argparse
import os
import sys
import time
import zipfile
from pathlib import Path
from typing import Iterable, List, Optional, Tuple

PROJECT_ROOT = Path(__file__).resolve().parent.parent
DEFAULT_ARCHIVE_ROOT = "SmartHotelSystem"
DEFAULT_OUTPUT = PROJECT_ROOT / "dist" / "SmartHotelSystem-Windows.zip"

EXCLUDED_DIRS = {
    ".venv",
    "venv",
    "node_modules",
    "__pycache__",
    ".pytest_cache",
    ".git",
    ".idea",
    ".expo",
    ".gradle",
    ".cxx",
    "dist",
    "build",
}

EXCLUDED_FILES = {
    ".DS_Store",
    "Thumbs.db",
    ".env",
    "smart_hotel_dev.db",
}

EXCLUDED_SUFFIXES = (".pyc", ".pyo", ".pyd", ".log")

WINDOWS_INVALID_CHARS = set('<>:"|?*\\')
WINDOWS_RESERVED_NAMES = {
    "CON",
    "PRN",
    "AUX",
    "NUL",
    *(f"COM{i}" for i in range(1, 10)),
    *(f"LPT{i}" for i in range(1, 10)),
}


def validate_windows_relpath(rel_posix: str, max_length: int = 180) -> Optional[str]:
    """Return an error reason if rel_posix is unsafe for Windows Explorer extraction, else None."""
    if not rel_posix:
        return "Empty relative path"
    if len(rel_posix) > max_length:
        return f"Path exceeds {max_length} chars ({len(rel_posix)}): {rel_posix}"
    for part in rel_posix.split("/"):
        if not part:
            return f"Empty path segment in: {rel_posix}"
        if any(ch in WINDOWS_INVALID_CHARS for ch in part):
            return f"Windows-illegal character in: {rel_posix}"
        if part.endswith((" ", ".")):
            return f"Trailing space or dot in: {rel_posix}"
        if part.split(".")[0].upper() in WINDOWS_RESERVED_NAMES:
            return f"Windows-reserved device name in: {rel_posix}"
    return None


def iter_package_files(root: Path = PROJECT_ROOT) -> Iterable[Tuple[Path, str]]:
    """Yield (absolute_path, posix_rel_path) for every Windows-safe project file."""
    for dirpath, dirnames, filenames in os.walk(root):
        dirnames[:] = sorted(
            d for d in dirnames if d not in EXCLUDED_DIRS and not (Path(dirpath) / d).is_symlink()
        )
        for fname in sorted(filenames):
            if fname in EXCLUDED_FILES or fname.endswith(EXCLUDED_SUFFIXES):
                continue
            full_path = Path(dirpath) / fname
            if full_path.is_symlink() or not full_path.is_file():
                continue
            rel_posix = full_path.relative_to(root).as_posix()
            yield full_path, rel_posix


def create_windows_zip(
    output_path: Path = DEFAULT_OUTPUT,
    root: Path = PROJECT_ROOT,
    archive_root: str = DEFAULT_ARCHIVE_ROOT,
) -> Path:
    """Create and CRC-verify a standard Windows 11 compatible ZIP archive."""
    output_path = Path(output_path)
    output_path.parent.mkdir(parents=True, exist_ok=True)

    files = list(iter_package_files(root))
    if not files:
        raise RuntimeError(f"No files found to package under {root}")

    for _, rel_posix in files:
        arcname = f"{archive_root}/{rel_posix}" if archive_root else rel_posix
        err = validate_windows_relpath(arcname)
        if err:
            raise ValueError(err)

    tmp_path = output_path.with_suffix(".zip.tmp")
    if tmp_path.exists():
        tmp_path.unlink()

    try:
        with zipfile.ZipFile(
            tmp_path,
            mode="w",
            compression=zipfile.ZIP_DEFLATED,
            compresslevel=6,
            allowZip64=False,
        ) as zf:
            for full_path, rel_posix in files:
                arcname = f"{archive_root}/{rel_posix}" if archive_root else rel_posix
                st = full_path.stat()
                mtime = max(st.st_mtime, 315532800.0)  # >= 1980-01-01 (DOS ZIP epoch)
                dt = time.localtime(mtime)[:6]
                zinfo = zipfile.ZipInfo(filename=arcname, date_time=dt)
                zinfo.compress_type = zipfile.ZIP_DEFLATED
                zinfo.create_system = 0  # MS-DOS / Windows compatible external attributes
                zinfo.external_attr = 0o100644 << 16
                zf.writestr(zinfo, full_path.read_bytes())

        # Verify archive CRC integrity & reject Zip64/symlinks/illegal entries
        issues = inspect_zip_for_windows(tmp_path)
        if issues:
            raise RuntimeError(f"Generated ZIP failed Windows verification: {issues}")

        tmp_path.replace(output_path)
    finally:
        if tmp_path.exists():
            tmp_path.unlink()

    return output_path


def inspect_zip_for_windows(zip_path: Path) -> List[str]:
    """Verify a ZIP archive is valid and safe for Windows 11 Explorer extraction."""
    issues: List[str] = []
    try:
        with zipfile.ZipFile(zip_path, "r") as zf:
            bad_member = zf.testzip()
            if bad_member is not None:
                issues.append(f"CRC mismatch in member: {bad_member}")
            for info in zf.infolist():
                if info.filename.startswith("__MACOSX/") or info.filename.endswith("/.DS_Store"):
                    issues.append(f"macOS metadata entry: {info.filename}")
                mode = (info.external_attr >> 16) & 0o170000
                if mode == 0o120000:
                    issues.append(f"POSIX symlink entry unsupported by Windows ZIP: {info.filename}")
                err = validate_windows_relpath(info.filename.rstrip("/"))
                if err and not info.is_dir():
                    issues.append(err)
    except zipfile.BadZipFile as exc:
        issues.append(f"Invalid ZIP file: {exc}")
    return issues


def main() -> None:
    parser = argparse.ArgumentParser(description="Package a Windows 11 compatible ZIP archive.")
    parser.add_argument(
        "-o",
        "--output",
        type=Path,
        default=DEFAULT_OUTPUT,
        help=f"Output ZIP path (default: {DEFAULT_OUTPUT})",
    )
    parser.add_argument(
        "--verify",
        type=Path,
        default=None,
        help="Inspect an existing ZIP file for Windows 11 compatibility issues",
    )
    args = parser.parse_args()

    if args.verify is not None:
        problems = inspect_zip_for_windows(args.verify)
        if problems:
            print(f"INVALID for Windows 11 ({len(problems)} issues):")
            for p in problems[:20]:
                print(" -", p)
            sys.exit(1)
        print(f"OK: {args.verify} is valid and Windows 11 compatible.")
        return

    out = create_windows_zip(output_path=args.output)
    size_kb = out.stat().st_size / 1024.0
    print(f"Created Windows 11 compatible ZIP: {out} ({size_kb:.1f} KB)")


if __name__ == "__main__":
    main()
