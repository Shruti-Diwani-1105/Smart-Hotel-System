<div align="center">

# 🏨 Smart Hotel & Restaurant Management System

**An enterprise-grade, local-Wi-Fi-first hospitality operating system unifying Windows desktop terminals and Android staff handhelds.**

[![Python](https://img.shields.io/badge/Python-3.12+-3776AB?style=for-the-badge&logo=python&logoColor=white)](https://www.python.org/)
[![FastAPI](https://img.shields.io/badge/FastAPI-0.115+-009688?style=for-the-badge&logo=fastapi&logoColor=white)](https://fastapi.tiangolo.com/)
[![PySide6](https://img.shields.io/badge/PySide6-Qt_WebEngine-41CD52?style=for-the-badge&logo=qt&logoColor=white)](https://doc.qt.io/qtforpython-6/)
[![React Native](https://img.shields.io/badge/React_Native-0.74-61DAFB?style=for-the-badge&logo=react&logoColor=black)](https://reactnative.dev/)
[![Expo](https://img.shields.io/badge/Expo-SDK_51-000020?style=for-the-badge&logo=expo&logoColor=white)](https://expo.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.3-3178C6?style=for-the-badge&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![SQLAlchemy](https://img.shields.io/badge/SQLAlchemy-2.0-D71F00?style=for-the-badge&logo=sqlalchemy&logoColor=white)](https://www.sqlalchemy.org/)

[Overview](#-system-overview) • [Download](#-download-desktop--mobile-apps) • [Architecture](#-architecture) • [Key Features](#-key-features) • [Tech Stack](#-technology-stack) • [Quick Start](#-windows-10--11-quick-start) • [Roles](#-user-roles--credentials) • [Testing](#-automated-testing)

</div>

---

## 💾 Download Desktop & Mobile Apps

You can install and run **Smart Hotel System** directly without setting up Python, Node.js, or build tools:

### 🖥️ Windows Desktop Terminal (Admin • Receptionist • Cashier)
1. **Download:**
   - 👉 [**Direct Download Installer (`Smart-Hotel-System-Setup.exe` — 159 MB)**](https://github.com/Shruti-Diwani-1105/Smart-Hotel-System/releases/latest/download/Smart-Hotel-System-Setup.exe) *(Recommended — one-click Windows installer)*
   - 📦 [**Portable ZIP (`Smart-Hotel-System-Windows.zip` — 231 MB)**](https://github.com/Shruti-Diwani-1105/Smart-Hotel-System/releases/latest/download/Smart-Hotel-System-Windows.zip) *(Extract and run `Smart Hotel System.exe`)*
2. **Install & Launch:** Double-click **`Smart-Hotel-System-Setup.exe`** (or extract the portable ZIP and launch **`Smart Hotel System.exe`**) on any Windows 10/11 computer.

### 📱 Android Staff App (Waiter • Chef KDS)
1. **Download:**
   - 🤖 [**Direct Download Android APK (`Smart-Hotel-System.apk` — 70 MB)**](https://github.com/Shruti-Diwani-1105/Smart-Hotel-System/releases/latest/download/Smart-Hotel-System.apk) *(Install directly on Android devices)*
2. **Install & Connect:** Open **`Smart-Hotel-System.apk`** on your Android phone/tablet (enable *"Install from unknown sources"* if prompted), then connect to your Windows PC's local Wi-Fi IP (`:8000`).

> **Latest Updates:** Includes Forgot Password with 3-step Email OTP verification and Admin controls to remove tables and rooms.

---

## 🌟 System Overview

The **Smart Hotel & Restaurant Management System** is an on-premises hospitality suite built to operate autonomously on a hotel's local Wi-Fi network without requiring constant internet access.

- **🖥️ Windows Desktop Terminal** — Native Windows 10/11 application (`PySide6` + `Qt WebEngine`) for **Admin**, **Receptionist**, and **Cashier** operations, also packagable into a standalone `.exe` installer.
- **📱 Android Staff Handheld** — Mobile application (`React Native` + `Expo` + `TypeScript`) for **Waiters** (table & room service ordering) and **Chefs** (multi-station Kitchen Display System), backed by a local `expo-sqlite` outbox queue.
- **⚡ Authoritative FastAPI Backend** — High-performance REST + WebSocket server with `SQLAlchemy 2.0`, `PostgreSQL` (with SQLite fallback), JWT (`HS256`) role-based security, and integer paise financial arithmetic.
- **🔄 Offline-Resilient Sync** — Queues mobile orders locally during Wi-Fi dropouts and synchronizes with idempotency protection so orders are never duplicated.

---

## 🏗 Architecture

```mermaid
flowchart LR
    subgraph Desktop["🖥️ Windows Desktop Terminal"]
        UI["PySide6 + Qt WebEngine\n(Admin • Receptionist • Cashier)"]
    end

    subgraph Mobile["📱 Android Staff App (Expo / RN)"]
        Waiter["Waiter Order Intake"]
        Chef["Chef KDS Board"]
        Outbox[("SQLite Outbox\n(Offline Queue)")]
        Waiter --> Outbox
    end

    subgraph Backend["⚡ On-Premises Backend (Local Wi-Fi :8000)"]
        API["FastAPI REST API\n(JWT Auth • Billing • Folios)"]
        WS["WebSocket Hub\n(Live KDS & Table Sync)"]
        DB[("PostgreSQL / SQLite\nSQLAlchemy 2.0 ORM")]
        API --> DB
        WS --> API
    end

    UI <-->|HTTP / WS| API
    UI <-->|Real-Time| WS
    Outbox <-->|Idempotent Sync| API
    Chef <-->|Live Tickets| WS
```

---

## ✨ Key Features

| Module | Highlights |
| :--- | :--- |
| **👑 Admin Console** | Executive dashboard, financial analytics, staff directory, menu & disease-aware dietary tags, room inventory, and Excel/PDF reporting |
| **🛎️ Receptionist Desk** | Guest check-in/check-out, room allocation, advance deposit tracking, and live room-status board |
| **💳 Cashier & Billing** | Combined room + dining folios, integer paise arithmetic, Indian GST (`CGST`/`SGST`), split payments, immutable invoices, and `80mm`/`58mm` ESC/POS receipts + A4 PDFs |
| **🍽️ Waiter Handheld** | Table selection, dine-in & room-service order creation linked to active bookings, bill requests, and offline order queuing |
| **👨‍🍳 Chef KDS** | Multi-station Kitchen Display System (`New → Accepted → Preparing → Ready`), prep timers, and instant WebSocket ready alerts |

---

## 🧰 Technology Stack

| Layer | Technologies |
| :--- | :--- |
| **Desktop Client** | Python 3.12+, PySide6, Qt WebEngine (`QWebEngineView`), HTML5, CSS3, ES6 JavaScript |
| **Mobile Client** | React Native 0.74, Expo SDK 51, TypeScript, React Navigation, Axios, WebSockets, `expo-sqlite` |
| **Backend API** | Python, FastAPI, Uvicorn, Pydantic v2, PyJWT (`HS256`), bcrypt, WebSockets |
| **Database & ORM** | PostgreSQL / SQLite fallback, SQLAlchemy 2.0 ORM, Alembic |
| **Financial & Docs** | Integer Paise Arithmetic, CGST/SGST Tax Engine, ReportLab (PDF), OpenPyXL (Excel), ESC/POS Thermal Receipts |
| **Packaging** | PyInstaller (`Smart Hotel System.spec`), Inno Setup 6 (`installer.iss`) |

---

## 📁 Project Structure

```text
SmartHotelSystem/
├── backend/
│   ├── app/
│   │   ├── api/v1/          # REST endpoints (auth, rooms, reservations, menu, orders, kitchen, billing, sync, reports)
│   │   ├── auth/            # JWT & bcrypt security helpers
│   │   ├── database/        # Session management & DB initializer/seeder
│   │   ├── models/          # SQLAlchemy 2.0 ORM models
│   │   ├── schemas/         # Pydantic v2 request/response schemas
│   │   ├── services/        # Billing calculator & business logic
│   │   └── sockets/         # WebSocket connection manager
│   └── requirements.txt
├── desktop/
│   ├── frontend/            # HTML/CSS/JS UI served inside Qt WebEngine
│   ├── assets/              # App icons
│   ├── main.py              # PySide6 desktop entry point
│   └── requirements.txt
├── mobile/
│   ├── src/                 # Waiter, Chef KDS, Auth & SyncQueue TypeScript modules
│   ├── android/             # Native Android project
│   ├── App.tsx
│   └── package.json
├── scripts/
│   ├── windows/             # PowerShell setup, PyInstaller build & .bat launchers
│   ├── run_local_server.py  # LAN-aware local server runner
│   └── package_for_windows.py
└── tests/                   # Pytest end-to-end & compatibility test suite
```

---

## 🚀 Windows 10 / 11 Quick Start

### 1. Environment Setup & Database Initialization
Run the one-click setup script in PowerShell:
```powershell
.\scripts\windows\setup_windows.ps1
```

<details>
<summary>Or set up manually in PowerShell</summary>

```powershell
# Create and activate Python virtual environment
py -3 -m venv .venv
.\.venv\Scripts\Activate.ps1

# Install backend & desktop dependencies
python -m pip install -r backend\requirements.txt
python -m pip install -r desktop\requirements.txt

# Initialize database schema & seed initial master data
python -m backend.app.database.init_db
```

</details>

### 2. Launch Local On-Premises Server
Double-click `scripts\windows\launch_server.bat` or run:
```powershell
.\.venv\Scripts\python.exe scripts\run_local_server.py
```
> The server prints your machine's local Wi-Fi IP (e.g., `192.168.1.100:8000`) for mobile devices. If mobile handhelds cannot connect over Wi-Fi, allow TCP port `8000` (Private network) in Windows Defender Firewall.

### 3. Launch Windows Desktop Application
Double-click `scripts\windows\launch_desktop.bat` or run:
```powershell
.\.venv\Scripts\python.exe desktop\main.py
```
Pass `--local-only` (`desktop\main.py --local-only`) to bind only to `127.0.0.1` instead of serving LAN mobile clients.

### 4. Launch Mobile Application (Android Waiter & Chef)
```powershell
cd mobile
npm install
npm run android
```
> Android Emulator automatically uses `10.0.2.2`. For a physical Android device on the same Wi-Fi, enter your Windows PC's local Wi-Fi IP printed in Step 2.

### 5. Build Standalone Windows `.exe` / Installer (Optional)
```powershell
.\scripts\windows\build_windows_exe.ps1
```
- Portable bundle: `dist\Smart Hotel System\Smart Hotel System.exe`
- With **Inno Setup 6** installed: `dist\installer\Smart Hotel System Setup.exe`
- Clean source archive: `.\.venv\Scripts\python.exe scripts\package_for_windows.py` → `dist\SmartHotelSystem-Windows.zip`

---

## 🔐 User Roles & Credentials

| Role | Username | Email | Default Password | Capabilities |
| :--- | :--- | :--- | :--- | :--- |
| **Admin** | `admin` | `admin@gmail.com` | `admin123` | Full system administration, analytics, reports, menu, rooms, staff, inventory |
| **Receptionist** | `reception` | `reception@gmail.com` | `hotel123` | Guest check-in/out, room allocation, folios, advance payments |
| **Cashier** | `cashier` | `cashier@gmail.com` | `cash123` | Folio settlement, invoices, split payments, thermal receipts |
| **Waiter** | `waiter1` | `waiter1@gmail.com` | `waiter123` | Handheld table/room food ordering, bill requests |
| **Chef** | `chef1` | `chef1@gmail.com` | `chef123` | Multi-station KDS ticket board, prep timers, ready signals |

---

## 🧪 Automated Testing

Run the full `pytest` suite:
```powershell
.\.venv\Scripts\python.exe -m pytest tests\ -v
```

Test modules in `tests/` cover:
- `test_auth_register.py` — Role-based authentication & JWT claim enforcement
- `test_admin_directory.py` & `test_disease_menu_admin.py` — Staff directory, menu & dietary administration
- `test_receptionist_rooms_panel.py` — Check-in, room allocation, and advance deposits
- `test_mobile_flows.py` — Waiter ordering, Chef KDS lifecycle, and offline sync idempotency
- `test_cashier_panel.py` — Combined folios, CGST/SGST tax math, and immutable invoices
- `test_system_flows.py` — End-to-end multi-role hospitality workflows
- `test_windows_compatibility.py` — Windows pathing & packaging checks
