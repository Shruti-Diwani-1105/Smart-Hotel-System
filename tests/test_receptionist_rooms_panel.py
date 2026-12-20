import json
import shutil
import subprocess
from datetime import datetime, timedelta, timezone

from tests.conftest import get_auth_token


def test_receptionist_panel_serves_room_only_navigation(client):
    app_js = client.get("/js/app.js")
    assert app_js.status_code == 200
    assert "isReceptionist()" in app_js.text
    assert "room-bookings" in app_js.text
    assert "room-status" in app_js.text

    api_js = client.get("/js/api.js")
    assert api_js.status_code == 200
    assert "updateRoomStatus" in api_js.text
    assert "transferRoom" in api_js.text

    node_bin = shutil.which("node")
    if node_bin:
        probe_script = r"""
const fs = require("fs");
const vm = require("vm");
const code = fs.readFileSync("desktop/frontend/js/app.js", "utf8");
const context = {
  window: {
    location: { hash: "", origin: "http://127.0.0.1:8000" },
    addEventListener: () => {}
  },
  document: {
    getElementById: () => null,
    querySelectorAll: () => []
  },
  ApiClient: { getUser: () => ({}), getToken: () => null }
};
vm.createContext(context);
vm.runInContext(code + "\nthis.__App = App;", context);
const App = context.__App;

App.currentUser = { role: "receptionist", user_id: "u1", full_name: "Pooja Patel" };
const recNav = App.getNavItems().map((x) => x.id);
const recResult = {
  isReceptionist: App.isReceptionist(),
  defaultModule: App.getDefaultModule(),
  navIds: recNav,
  blocked: ["dashboard", "orders", "tables", "menu", "billing", "inventory", "reports"].map((m) => App.isModuleAllowed(m))
};

App.currentUser = { role: "admin", user_id: "u2", full_name: "Rajesh Sharma" };
const adminNav = App.getNavItems().map((x) => x.id);

console.log(JSON.stringify({ recResult, adminNav }));
"""
        proc = subprocess.run([node_bin, "-e", probe_script], capture_output=True, text=True, encoding="utf-8", check=True)
        parsed = json.loads(proc.stdout.strip())
        assert parsed["recResult"]["isReceptionist"] is True
        assert parsed["recResult"]["defaultModule"] == "rooms"
        assert parsed["recResult"]["navIds"] == ["rooms", "room-bookings", "room-status", "room-bills"]
        assert parsed["recResult"]["blocked"] == [False, False, False, False, False, False, False]
        assert parsed["adminNav"] == ["dashboard", "orders", "tables", "rooms", "menu", "billing", "inventory", "reports"]


def test_receptionist_room_management_endpoints(client):
    rec_token = get_auth_token(client, "reception", "hotel123")
    headers = {"Authorization": f"Bearer {rec_token}"}

    # 1. View room categories & available rooms
    cats_res = client.get("/api/v1/rooms/categories", headers=headers)
    assert cats_res.status_code == 200
    assert len(cats_res.json()) >= 1

    avail_rooms = client.get("/api/v1/rooms/?status=available", headers=headers).json()
    assert len(avail_rooms) >= 2
    first_room = avail_rooms[0]
    second_room = avail_rooms[1]

    # 2. Check-in guest into first available room with male/female counts and compulsory phone/email/ID proof validation
    for bad_phone in ("981122334", "98112233445", "98112abcde"):
        invalid_phone_res = client.post(
            "/api/v1/reservations/check-in",
            json={
                "customer_name": "Ananya Verma",
                "customer_phone": bad_phone,
                "customer_email": "ananya@example.com",
                "customer_id_proof_type": "Aadhaar",
                "customer_id_proof_number": "4455-6677-8899",
                "room_id": first_room["id"],
                "expected_check_out_time": (datetime.now(timezone.utc) + timedelta(days=2)).isoformat(),
                "adults_count": 2,
                "children_count": 0,
                "male_count": 1,
                "female_count": 1,
                "advance_paid_paise": 50000,
            },
            headers=headers,
        )
        assert invalid_phone_res.status_code == 422

    for invalid_override in (
        {"customer_email": ""},
        {"customer_email": "not-an-email"},
        {"customer_id_proof_type": ""},
        {"customer_id_proof_number": "   "},
    ):
        base_payload = {
            "customer_name": "Ananya Verma",
            "customer_phone": "9811223344",
            "customer_email": "ananya@example.com",
            "customer_id_proof_type": "Aadhaar",
            "customer_id_proof_number": "4455-6677-8899",
            "room_id": first_room["id"],
            "expected_check_out_time": (datetime.now(timezone.utc) + timedelta(days=2)).isoformat(),
            "adults_count": 2,
            "children_count": 0,
            "male_count": 1,
            "female_count": 1,
            "advance_paid_paise": 50000,
        }
        base_payload.update(invalid_override)
        invalid_doc_res = client.post("/api/v1/reservations/check-in", json=base_payload, headers=headers)
        assert invalid_doc_res.status_code == 422

    bad_checkin = client.post(
        "/api/v1/reservations/check-in",
        json={
            "customer_name": "Ananya Verma",
            "customer_phone": "9811223344",
            "customer_email": "ananya@example.com",
            "customer_id_proof_type": "Aadhaar",
            "customer_id_proof_number": "4455-6677-8899",
            "room_id": first_room["id"],
            "expected_check_out_time": (datetime.now(timezone.utc) + timedelta(days=2)).isoformat(),
            "adults_count": 2,
            "children_count": 0,
            "male_count": -1,
            "female_count": 1,
            "advance_paid_paise": 50000,
        },
        headers=headers,
    )
    assert bad_checkin.status_code == 422

    checkin_res = client.post(
        "/api/v1/reservations/check-in",
        json={
            "customer_name": "Ananya Verma",
            "customer_phone": "9811223344",
            "customer_email": "ananya@example.com",
            "customer_id_proof_type": "Aadhaar",
            "customer_id_proof_number": "4455-6677-8899",
            "room_id": first_room["id"],
            "expected_check_out_time": (datetime.now(timezone.utc) + timedelta(days=2)).isoformat(),
            "adults_count": 2,
            "children_count": 1,
            "male_count": 1,
            "female_count": 2,
            "advance_paid_paise": 50000,
        },
        headers=headers,
    )
    assert checkin_res.status_code == 200, checkin_res.text
    checkin_data = checkin_res.json()
    assert checkin_data["male_count"] == 1
    assert checkin_data["female_count"] == 2
    booking_id = checkin_data["id"]

    active_bookings = client.get("/api/v1/reservations/active", headers=headers).json()
    matched = next(b for b in active_bookings if b["id"] == booking_id)
    assert matched["male_count"] == 1
    assert matched["female_count"] == 2

    # 3. Add an incidental room charge
    charge_res = client.post(
        f"/api/v1/reservations/{booking_id}/charges",
        json={
            "charge_type": "extra_bed",
            "description": "Extra rollaway bed",
            "amount_paise": 75000,
            "tax_paise": 0,
        },
        headers=headers,
    )
    assert charge_res.status_code == 200, charge_res.text

    # 4. Transfer guest to second available room (old room becomes cleaning)
    transfer_res = client.post(
        f"/api/v1/reservations/{booking_id}/transfer?new_room_id={second_room['id']}",
        headers=headers,
    )
    assert transfer_res.status_code == 200, transfer_res.text

    # 5. Update old room from cleaning back to available, then verify notes can be cleared
    status_res = client.patch(
        f"/api/v1/rooms/{first_room['id']}/status",
        json={"status": "available", "notes": "Cleaned and inspected"},
        headers=headers,
    )
    assert status_res.status_code == 200, status_res.text
    assert status_res.json()["status"] == "available"
    assert status_res.json()["notes"] == "Cleaned and inspected"

    clear_res = client.patch(
        f"/api/v1/rooms/{first_room['id']}/status",
        json={"status": "available", "notes": ""},
        headers=headers,
    )
    assert clear_res.status_code == 200, clear_res.text
    assert clear_res.json()["notes"] is None

    # Cleanup: check out temporary booking so shared session DB stays clean for downstream tests
    cashier_token = get_auth_token(client, "cashier", "cash123")
    inv_res = client.post(
        "/api/v1/billing/invoices",
        json={"room_booking_id": booking_id},
        headers={"Authorization": f"Bearer {cashier_token}"},
    )
    assert inv_res.status_code == 200, inv_res.text
    client.patch(
        f"/api/v1/rooms/{second_room['id']}/status",
        json={"status": "available"},
        headers=headers,
    )


def test_receptionist_checkout_shows_bill_and_records_payment_method(client):
    rec_token = get_auth_token(client, "reception", "hotel123")
    rec_headers = {"Authorization": f"Bearer {rec_token}"}
    waiter_token = get_auth_token(client, "waiter1", "waiter123")
    waiter_headers = {"Authorization": f"Bearer {waiter_token}"}

    # Receptionist cannot invoice restaurant-only table orders
    tables = client.get("/api/v1/tables/", headers=waiter_headers).json()
    free_table = next(t for t in tables if t["status"] == "available")
    menu_items = client.get("/api/v1/menu/items", headers=waiter_headers).json()
    dine_ord = client.post(
        "/api/v1/orders/",
        json={"order_type": "dine_in", "table_id": free_table["id"], "items": [{"menu_item_id": menu_items[0]["id"], "quantity": 1}]},
        headers=waiter_headers,
    ).json()
    forbidden_res = client.post("/api/v1/billing/invoices", json={"order_id": dine_ord["id"]}, headers=rec_headers)
    assert forbidden_res.status_code == 403

    # Clean up dine-in order
    cashier_token = get_auth_token(client, "cashier", "cash123")
    assert client.post("/api/v1/billing/invoices", json={"order_id": dine_ord["id"]}, headers={"Authorization": f"Bearer {cashier_token}"}).status_code == 200

    # Receptionist checks in a guest
    avail_rooms = client.get("/api/v1/rooms/?status=available", headers=rec_headers).json()
    room = avail_rooms[0]
    booking = client.post(
        "/api/v1/reservations/check-in",
        json={
            "customer_name": "Meera Nair",
            "customer_phone": "9822334455",
            "customer_email": "meera.nair@example.com",
            "customer_id_proof_type": "Driving License",
            "customer_id_proof_number": "DL-04-2020-9911",
            "room_id": room["id"],
            "expected_check_out_time": (datetime.now(timezone.utc) + timedelta(days=1)).isoformat(),
            "adults_count": 1,
            "children_count": 0,
            "male_count": 0,
            "female_count": 1,
            "advance_paid_paise": 50000,
        },
        headers=rec_headers,
    ).json()

    # Receptionist previews bill before checkout
    preview_res = client.get(f"/api/v1/billing/preview?room_booking_id={booking['id']}", headers=rec_headers)
    assert preview_res.status_code == 200
    preview = preview_res.json()
    assert preview["net_payable_paise"] > 0
    assert preview["room_id"] == room["id"]

    # Verify desktop reception UI shows Check Out button, bill summary, payment method prompt, and Mark Available controls
    node_bin = shutil.which("node")
    if node_bin:
        probe_script = r"""
const fs = require("fs");
const vm = require("vm");
const code = fs.readFileSync("desktop/frontend/js/app.js", "utf8");
const preview = %s;
const booking = %s;
const cleaningRoom = %s;
const elements = {};
function makeEl(id) {
  if (!elements[id]) {
    elements[id] = {
      id,
      innerHTML: "",
      innerText: "",
      textContent: "",
      value: "",
      style: {},
      required: false,
      classList: { add: () => {}, remove: () => {} },
      addEventListener: () => {},
      appendChild: () => {},
      remove: () => {},
      focus: () => {}
    };
  }
  return elements[id];
}
const context = {
  window: { location: { hash: "", origin: "http://127.0.0.1:8000" }, addEventListener: () => {} },
  document: {
    getElementById: (id) => makeEl(id),
    querySelectorAll: () => [],
    createElement: () => makeEl("created-" + Math.random())
  },
  setTimeout: () => {},
  ApiClient: {
    getUser: () => ({ role: "receptionist", user_id: "u1", full_name: "Pooja Patel" }),
    getToken: () => "tok",
    getBillingPreview: () => Promise.resolve(preview),
    getRooms: () => Promise.resolve([cleaningRoom]),
    getRoomCategories: () => Promise.resolve([]),
    getActiveBookings: () => Promise.resolve([]),
    createInvoice: () => Promise.resolve({ id: "inv-1", invoice_number: "INV-1", net_payable_paise: 1000 }),
    recordPayment: () => Promise.resolve({ message: "ok" }),
    getThermalReceiptText: () => Promise.resolve({ receipt_text: "RECEIPT" })
  }
};
vm.createContext(context);
vm.runInContext(code + "\nthis.__App = App;", context);
const App = context.__App;
App.currentUser = { role: "receptionist", user_id: "u1", full_name: "Pooja Patel" };
App._roomBookingsState = { bookings: [booking], rooms: [], search: "" };
App.renderRoomBookingsTable();
const tableHtml = makeEl("room-bookings-table-wrap").innerHTML;

App._roomState = { rooms: [{ ...cleaningRoom, status: "cleaning" }], categories: [], activeBookings: [], bookingByRoomId: {}, search: "", floorFilter: "", statusFilter: "", categoryFilter: "" };
App.renderRoomMatrixGrid();
const matrixHtml = makeEl("room-matrix-grid-wrap").innerHTML;

App.showFolioModal({ room_booking_id: booking.id }).then(async () => {
  const folioHtml = makeEl("modal-container").innerHTML;
  await App.showCheckOutModal(booking.id);
  const checkoutHtml = makeEl("modal-container").innerHTML;
  await App.finalizeInvoice(
    { room_booking_id: booking.id, room_status_after_checkout: "cleaning" },
    { checkoutMode: true, checkoutRoom: { id: cleaningRoom.id, number: cleaningRoom.room_number, status: "cleaning" } }
  );
  const receiptHtml = makeEl("modal-container").innerHTML;
  await App.showCheckInModal(cleaningRoom.id);
  const checkinHtml = makeEl("modal-container").innerHTML;
  console.log(JSON.stringify({ tableHtml, matrixHtml, folioHtml, checkoutHtml, receiptHtml, checkinHtml }));
});
""" % (json.dumps(preview), json.dumps(booking), json.dumps(room))
        proc = subprocess.run([node_bin, "-e", probe_script], capture_output=True, text=True, encoding="utf-8", check=True)
        out = json.loads(proc.stdout.strip())
        assert "showCheckOutModal" in out["tableHtml"]
        assert "Check Out" in out["tableHtml"]
        assert "0 Male, 1 Female" in out["tableHtml"]
        assert 'id="chk-male"' in out["checkinHtml"]
        assert 'id="chk-female"' in out["checkinHtml"]
        assert 'maxlength="10"' in out["checkinHtml"]
        assert 'pattern="\\d{10}"' in out["checkinHtml"]
        assert "Male" in out["checkinHtml"]
        assert "Female" in out["checkinHtml"]
        assert "quickMarkRoomAvailable" in out["matrixHtml"]
        assert "Mark Available" in out["matrixHtml"]
        assert "Check Out &amp; Pay" in out["folioHtml"]
        assert "Guest Check-Out: Bill &amp; Payment" in out["checkoutHtml"]
        assert "Net Payable Balance:" in out["checkoutHtml"]
        assert "Payment Method" in out["checkoutHtml"]
        assert "-- Select Payment Method --" in out["checkoutHtml"]
        assert 'value="upi"' in out["checkoutHtml"]
        assert "Room Status After Check-Out" in out["checkoutHtml"]
        assert "Available (Ready for Check-In)" in out["checkoutHtml"]
        assert "Confirm Check-Out &amp; Payment" in out["checkoutHtml"]
        assert "markRoomAvailableFromCheckout" in out["receiptHtml"]
        assert "Mark Room Available" in out["receiptHtml"]

    # Receptionist generates checkout invoice, records payment method (UPI), and marks room available directly at checkout
    inv_res = client.post(
        "/api/v1/billing/invoices",
        json={"room_booking_id": booking["id"], "room_status_after_checkout": "available"},
        headers=rec_headers,
    )
    assert inv_res.status_code == 200, inv_res.text
    invoice = inv_res.json()

    pay_res = client.post(
        "/api/v1/billing/payments",
        json={
            "invoice_id": invoice["id"],
            "payment_type": "settlement",
            "payment_method": "upi",
            "amount_paise": invoice["balance_amount_paise"],
            "transaction_reference": "UPI/REC/1001",
        },
        headers=rec_headers,
    )
    assert pay_res.status_code == 200, pay_res.text
    assert pay_res.json()["balance_remaining_paise"] == 0

    checked_out_booking = client.get(f"/api/v1/reservations/{booking['id']}", headers=rec_headers).json()
    assert checked_out_booking["status"] == "checked_out"

    # Room is immediately available because room_status_after_checkout="available" was selected
    refreshed_room = next(r for r in client.get("/api/v1/rooms/", headers=rec_headers).json() if r["id"] == room["id"])
    assert refreshed_room["status"] == "available"

    # Receptionist sees this room bill in /billing/invoices and in the Room Bills UI
    rec_invoices = client.get("/api/v1/billing/invoices", headers=rec_headers).json()
    assert any(inv["id"] == invoice["id"] for inv in rec_invoices)
    assert all(inv["bill_type"] == "hotel_folio" for inv in rec_invoices)

    if node_bin:
        room_bills_probe = r"""
const fs = require("fs");
const vm = require("vm");
const code = fs.readFileSync("desktop/frontend/js/app.js", "utf8");
const roomInv = %s;
const elements = {};
function makeEl(id) {
  if (!elements[id]) {
    elements[id] = { id, innerHTML: "", innerText: "", textContent: "", style: {}, classList: { add: () => {}, remove: () => {} }, appendChild: () => {}, remove: () => {} };
  }
  return elements[id];
}
const context = {
  window: { location: { hash: "", origin: "http://127.0.0.1:8000" }, addEventListener: () => {} },
  document: { getElementById: (id) => makeEl(id), querySelectorAll: () => [], createElement: () => makeEl("c") },
  ApiClient: {
    getUser: () => ({ role: "receptionist", user_id: "u1", full_name: "Pooja Patel" }),
    getToken: () => "tok",
    getActiveBookings: () => Promise.resolve([]),
    getInvoices: () => Promise.resolve([roomInv])
  }
};
vm.createContext(context);
vm.runInContext(code + "\nthis.__App = App;", context);
const App = context.__App;
App.currentUser = { role: "receptionist", user_id: "u1", full_name: "Pooja Patel" };
App.renderRoomBillsView().then(() => {
  console.log(JSON.stringify({ html: makeEl("view-content").innerHTML }));
});
""" % json.dumps(invoice)
        proc2 = subprocess.run([node_bin, "-e", room_bills_probe], capture_output=True, text=True, encoding="utf-8", check=True)
        out2 = json.loads(proc2.stdout.strip())
        assert "Active Hotel Room Folios Pending Checkout" in out2["html"]
        assert "Saved Room Bills &amp; Invoices History (1)" in out2["html"]
        assert invoice["invoice_number"] in out2["html"]
        assert "View Bill" in out2["html"]
        assert "Receipt" in out2["html"]
