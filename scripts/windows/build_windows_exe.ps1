# Build standalone Windows 10/11 executable (and optional Inno Setup installer)
# Run from PowerShell: .\scripts\windows\build_windows_exe.ps1
$ErrorActionPreference = "Stop"

$ProjectRoot = (Resolve-Path (Join-Path $PSScriptRoot "..\..")).Path
Set-Location $ProjectRoot

$VenvPython = Join-Path $ProjectRoot ".venv\Scripts\python.exe"
if (-not (Test-Path $VenvPython)) {
    throw "Virtual environment (.venv) not found. Run .\scripts\windows\setup_windows.ps1 first."
}

Write-Host "[1/3] Installing packaging dependencies (PyInstaller + Pillow)..." -ForegroundColor Yellow
& $VenvPython -m pip install -r (Join-Path $ProjectRoot "desktop\requirements-build.txt")

Write-Host "[2/3] Building Windows Desktop bundle (dist\Smart Hotel System\Smart Hotel System.exe)..." -ForegroundColor Yellow
& $VenvPython (Join-Path $ProjectRoot "scripts\build_desktop.py")

$ExePath = Join-Path $ProjectRoot "dist\Smart Hotel System\Smart Hotel System.exe"
if (-not (Test-Path $ExePath)) {
    throw "Expected Windows executable was not generated at $ExePath"
}
Write-Host "Executable ready: $ExePath" -ForegroundColor Green

$InnoCompiler = @(
    "${env:ProgramFiles(x86)}\Inno Setup 6\ISCC.exe",
    "$env:ProgramFiles\Inno Setup 6\ISCC.exe"
) | Where-Object { Test-Path $_ } | Select-Object -First 1

if ($InnoCompiler) {
    Write-Host "[3/3] Compiling Windows Setup Installer via Inno Setup..." -ForegroundColor Yellow
    & $InnoCompiler (Join-Path $PSScriptRoot "installer.iss")
    Write-Host "Installer created in dist\installer\Smart Hotel System Setup.exe" -ForegroundColor Green
} else {
    Write-Host "[3/3] Inno Setup 6 not detected (optional). Portable folder ready at dist\Smart Hotel System\" -ForegroundColor Cyan
}
