# Windows 10/11 First-Time Setup Script
# Run from PowerShell: .\scripts\windows\setup_windows.ps1
$ErrorActionPreference = "Stop"

$ProjectRoot = (Resolve-Path (Join-Path $PSScriptRoot "..\..")).Path
Set-Location $ProjectRoot

Write-Host "============================================================" -ForegroundColor Cyan
Write-Host " Smart Hotel System - Windows Setup" -ForegroundColor Cyan
Write-Host "============================================================" -ForegroundColor Cyan

# Locate a real Python 3.12+ installation (ignoring the Windows Store stub)
function Test-PythonCandidate {
    param([string[]]$Cmd)
    try {
        if ($Cmd.Count -eq 2) {
            & $Cmd[0] $Cmd[1] -c "import sys; sys.exit(0 if sys.version_info >= (3, 12) else 1)" 2>$null | Out-Null
        } else {
            & $Cmd[0] -c "import sys; sys.exit(0 if sys.version_info >= (3, 12) else 1)" 2>$null | Out-Null
        }
        return ($LASTEXITCODE -eq 0)
    } catch {
        return $false
    }
}

$PythonCmd = $null
$Candidates = @()
if (Get-Command py -ErrorAction SilentlyContinue) {
    $Candidates += ,@("py", "-3")
}
$PythonOnPath = Get-Command python -ErrorAction SilentlyContinue
if ($PythonOnPath -and $PythonOnPath.Source -notlike "*\Microsoft\WindowsApps\*") {
    $Candidates += ,@($PythonOnPath.Source)
}
foreach ($KnownPath in @(
    "$env:LOCALAPPDATA\Programs\Python\Python313\python.exe",
    "$env:LOCALAPPDATA\Programs\Python\Python312\python.exe",
    "$env:ProgramFiles\Python313\python.exe",
    "$env:ProgramFiles\Python312\python.exe"
)) {
    if (Test-Path $KnownPath) {
        $Candidates += ,@($KnownPath)
    }
}

foreach ($Candidate in $Candidates) {
    if (Test-PythonCandidate -Cmd $Candidate) {
        $PythonCmd = $Candidate
        break
    }
}

if (-not $PythonCmd) {
    Write-Error "Python 3.12+ was not found. Install it via 'winget install Python.Python.3.12' or from https://www.python.org/downloads/windows/ (check 'Add python.exe to PATH'), then re-run this script."
}

function Invoke-Py {
    param([string[]]$ArgsList)
    if ($PythonCmd.Count -eq 2) {
        & $PythonCmd[0] $PythonCmd[1] @ArgsList
    } else {
        & $PythonCmd[0] @ArgsList
    }
    if ($LASTEXITCODE -ne 0) {
        throw "Python command failed with exit code $LASTEXITCODE"
    }
}

$VenvPath = Join-Path $ProjectRoot ".venv"
$VenvPython = Join-Path $VenvPath "Scripts\python.exe"

$NeedsNewVenv = $true
if (Test-Path $VenvPython) {
    try {
        & $VenvPython -c "import sys; sys.exit(0)" 2>$null
        if ($LASTEXITCODE -eq 0) {
            $NeedsNewVenv = $false
        }
    } catch {
        $NeedsNewVenv = $true
    }
    if ($NeedsNewVenv) {
        Write-Host "[1/4] Existing .venv points to an invalid Python path; recreating .venv..." -ForegroundColor Yellow
        Remove-Item -Path $VenvPath -Recurse -Force
    }
}

if ($NeedsNewVenv) {
    Write-Host "[1/4] Creating Python virtual environment (.venv)..." -ForegroundColor Yellow
    Invoke-Py @("-m", "venv", ".venv")
} else {
    Write-Host "[1/4] Using existing virtual environment (.venv)." -ForegroundColor Green
}

Write-Host "[2/4] Upgrading pip and installing backend & desktop dependencies..." -ForegroundColor Yellow
& $VenvPython -m pip install --upgrade pip
& $VenvPython -m pip install -r (Join-Path $ProjectRoot "backend\requirements.txt")
& $VenvPython -m pip install -r (Join-Path $ProjectRoot "desktop\requirements.txt")

$EnvFile = Join-Path $ProjectRoot ".env"
if (-not (Test-Path $EnvFile)) {
    Write-Host "[3/4] Creating default Windows .env using portable SQLite database..." -ForegroundColor Yellow
    @"
PROJECT_NAME="Smart Hotel & Restaurant Management System"
API_V1_STR="/api/v1"
SECRET_KEY="change-this-to-a-strong-random-secret-key-in-production"
ALGORITHM="HS256"
HOST="0.0.0.0"
PORT=8000
ALLOWED_ORIGINS=["*"]
DATABASE_URL="sqlite:///./smart_hotel_dev.db"
BUSINESS_NAME="Smart Hotel System"
BUSINESS_ADDRESS="108 Royal Heritage Boulevard, New Delhi, India"
BUSINESS_PHONE="+91 98765 43210"
BUSINESS_EMAIL="contact@grandimperialpalace.com"
BUSINESS_GSTIN="07AAAAA0000A1Z5"
CURRENCY_CODE="INR"
CURRENCY_SYMBOL="₹"
RESTAURANT_CGST_RATE=2.5
RESTAURANT_SGST_RATE=2.5
HOTEL_ROOM_GST_RATE=12.0
"@ | Set-Content -Path $EnvFile -Encoding UTF8
} else {
    Write-Host "[3/4] Existing .env found; keeping current configuration." -ForegroundColor Green
}

Write-Host "[4/4] Initializing database and master seed data..." -ForegroundColor Yellow
& $VenvPython -m backend.app.database.init_db

Write-Host ""
Write-Host "Setup complete!" -ForegroundColor Green
Write-Host "  - Double-click scripts\windows\launch_desktop.bat to open the Desktop App."
Write-Host "  - Double-click scripts\windows\launch_server.bat to start the LAN server for mobile Waiter/Chef apps."
