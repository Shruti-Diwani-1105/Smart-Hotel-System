# Smart Hotel & Restaurant Management System

An enterprise-grade, production-oriented hospitality operating system combining desktop terminals for hotel administration and mobile handhelds for food service staff.

---

## 1. System Overview

- **Desktop Application**: Windows 10/11 native application built with **Python 3.12+**, **PySide6**, and **Qt WebEngine**, powering Admin, Receptionist, and Cashier operations.
- **Mobile Application**: Android staff application built with **React Native**, **Expo**, and **TypeScript**, powering Waiter order intake and Chef Kitchen Display Systems (KDS).
- **Authoritative On-Premises Backend**: High-performance **FastAPI** REST and WebSocket engine with **PostgreSQL** transactions and decimal-safe paise financial mathematics.
- **Local Wi-Fi First Architecture**: Runs autonomously within the local restaurant and hotel network without internet dependency. Offline transaction queuing handles temporary network disconnections without duplicate orders.

---

## 2. Technology Stack

| Layer | Technologies |
| :--- | :--- |
| **Desktop Client** | Python 3.12+, PySide6, Qt WebEngine (QWebEngineView), HTML5, CSS3, ES6 JavaScript |
| **Mobile Client** | React Native, Expo SDK 51, TypeScript, Axios, WebSockets, SQLite Outbox |
| **Backend API** | Python, FastAPI, Uvicorn, Pydantic v2, JWT (HS256), WebSockets |
| **Database** | PostgreSQL / SQLite fallback, SQLAlchemy 2.0 ORM, 32 Normalized Entities |
| **Financial Engine** | Integer Paise Arithmetic, Indian GST (CGST/SGST), Combined Folios, Immutable Invoices |
| **Printing & POS** | 80mm & 58mm ESC/POS Thermal Receipts, A4 Invoices |

---

## 3. User Roles & Pre-configured Credentials

| Role | Username | Email | Default Password | Permissions |
| :--- | :--- | :--- | :--- | :--- |
| **Admin** | `admin` | `admin@gmail.com` | `admin123` | Complete administration, financial metrics, reports, menu, rooms, staff, inventory |
| **Receptionist** | `reception` | `reception@gmail.com` | `hotel123` | Guest check-in, check-out, room folios, advance payments |
| **Cashier** | `cashier` | `cashier@gmail.com` | `cash123` | Folio settlement, invoices, split payments, thermal receipts |
| **Waiter** | `waiter1` | `waiter1@gmail.com` | `waiter123` | Handheld table/room food ordering, bill requests |
| **Chef** | `chef1` | `chef1@gmail.com` | `chef123` | Multi-station KDS ticket board, prep timers, ready signals |

---

## 4. Windows 10 / 11 Quick Start Guide

### Step 1: One-Click Environment Setup & Database Initialization (PowerShell)
```powershell
cd SmartHotelSystem
.\scripts\windows\setup_windows.ps1
```
Or manually in PowerShell:
```powershell
# Create and activate Python virtual environment
py -3 -m venv .venv
.\.venv\Scripts\Activate.ps1

# Install dependencies
python -m pip install -r backend\requirements.txt
python -m pip install -r desktop\requirements.txt

# Initialize database schema & seed initial master data
python -m backend.app.database.init_db
```

### Step 2: Run Automated End-to-End Tests
```powershell
.\.venv\Scripts\python.exe -m pytest tests\ -v
```

### Step 3: Launch Local On-Premises Server
Double-click `scripts\windows\launch_server.bat` or run:
```powershell
.\.venv\Scripts\python.exe scripts\run_local_server.py
```
*The server will print your machine's Wi-Fi IP (e.g. `192.168.1.100:8000`) for mobile connections. If mobile devices cannot reach port `8000` over Wi-Fi, allow TCP port `8000` (Private network) in Windows Defender Firewall.*

### Step 4: Launch Windows Desktop Application
Double-click `scripts\windows\launch_desktop.bat` or run:
```powershell
.\.venv\Scripts\python.exe desktop\main.py
```
Pass `--local-only` (`desktop\main.py --local-only`) if you want the desktop terminal to bind only to `127.0.0.1` instead of serving LAN mobile devices directly.

### Step 5: Build Standalone Windows `.exe` / Setup Installer
```powershell
.\scripts\windows\build_windows_exe.ps1
```
- Outputs portable Windows app bundle in `dist\Smart Hotel System\Smart Hotel System.exe`.
- If **Inno Setup 6** is installed, also builds `dist\installer\Smart Hotel System Setup.exe`.
- Packaged builds store SQLite data, logs, and WebEngine session profile in `%LOCALAPPDATA%\SmartHotelSystem` so installation under `Program Files` works without Administrator privileges.

### Step 6: Create a Clean Windows Source ZIP (Optional)
```powershell
.\.venv\Scripts\python.exe scripts\package_for_windows.py
```
- Outputs `dist\SmartHotelSystem-Windows.zip` (standard PKZIP deflate, excludes `.venv`, `node_modules`, `build`, `dist`, `.env`, and symlinks, and validates Windows Explorer filename rules).

### Step 7: Launch Mobile Application (Android Waiter & Chef)
```powershell
cd mobile
npm install
npm run android
```
*On mobile login, Android Emulator automatically uses `10.0.2.2`. For a physical Android smartphone connected to the same local Wi-Fi, enter your Windows PC's local Wi-Fi IP (e.g., `192.168.1.39`) printed in Step 3.*

---

## 5. Automated Test Coverage

The test suite in `tests/test_system_flows.py` verifies all mission-critical hospitality workflows:
1. **Authentication across all 5 user roles** with strict cryptographic JWT claim enforcement.
2. **Receptionist guest check-in**, room allocation, and advance deposit tracking.
3. **Waiter room service order creation** linked directly to active room booking IDs.
4. **Chef multi-station KDS ticket lifecycle** (New -> Accepted -> Preparing -> Ready notification).
5. **Combined Folio generation** combining room rent, food orders, incidental services, CGST/SGST, and advance deductions into immutable invoices.
6. **Reconnection synchronization & idempotency protection** preventing duplicate order entries upon network recovery.
