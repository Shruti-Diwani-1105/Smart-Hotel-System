const API_BASE_URL = (window.location.origin && window.location.origin.startsWith("http"))
  ? `${window.location.origin}/api/v1`
  : "http://127.0.0.1:8000/api/v1";

class ApiClient {
  static _refreshPromise = null;

  static getToken() {
    return localStorage.getItem("access_token");
  }

  static setToken(token) {
    localStorage.setItem("access_token", token);
  }

  static getRefreshToken() {
    return localStorage.getItem("refresh_token");
  }

  static setRefreshToken(token) {
    if (token) {
      localStorage.setItem("refresh_token", token);
    }
  }

  static getUser() {
    try {
      return JSON.parse(localStorage.getItem("current_user") || "{}");
    } catch {
      return {};
    }
  }

  static setUser(user) {
    localStorage.setItem("current_user", JSON.stringify(user));
  }

  static setSession(authResponse) {
    if (authResponse.access_token) {
      this.setToken(authResponse.access_token);
    }
    if (authResponse.refresh_token) {
      this.setRefreshToken(authResponse.refresh_token);
    }
    this.setUser(authResponse);
  }

  static logout() {
    if (typeof socketClient !== "undefined" && socketClient.disconnect) {
      socketClient.disconnect();
    }
    localStorage.removeItem("access_token");
    localStorage.removeItem("refresh_token");
    localStorage.removeItem("current_user");
    window.location.reload();
  }

  static async refreshSession() {
    const refreshToken = this.getRefreshToken();
    if (!refreshToken) return false;

    if (!this._refreshPromise) {
      this._refreshPromise = (async () => {
        try {
          const response = await fetch(`${API_BASE_URL}/auth/refresh`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ refresh_token: refreshToken })
          });
          if (!response.ok) {
            return response.status === 401 || response.status === 403 ? false : null;
          }
          const data = await response.json();
          this.setSession(data);
          return true;
        } catch {
          // Transient network failure: keep existing session
          return null;
        } finally {
          this._refreshPromise = null;
        }
      })();
    }
    return this._refreshPromise;
  }

  static async request(endpoint, options = {}, _retried = false) {
    const url = `${API_BASE_URL}${endpoint}`;
    const headers = {
      "Content-Type": "application/json",
      ...(options.headers || {})
    };

    const isAuthEndpoint =
      endpoint.includes("/auth/login") ||
      endpoint.includes("/auth/register") ||
      endpoint.includes("/auth/refresh") ||
      endpoint.includes("/auth/forgot-password") ||
      endpoint.includes("/auth/verify-reset-otp") ||
      endpoint.includes("/auth/reset-password");
    const token = this.getToken();
    if (token && !isAuthEndpoint) {
      headers["Authorization"] = `Bearer ${token}`;
    }

    const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
    const timeoutId = controller ? setTimeout(() => controller.abort(), 12000) : null;

    try {
      const response = await fetch(url, {
        ...options,
        headers,
        ...(controller ? { signal: controller.signal } : {})
      });
      if (timeoutId) clearTimeout(timeoutId);
      if (response.status === 401 && !isAuthEndpoint) {
        if (!_retried) {
          const refreshed = await this.refreshSession();
          if (refreshed === true) {
            return this.request(endpoint, options, true);
          }
          if (refreshed === null) {
            throw new Error("Server unreachable. Session preserved.");
          }
        }
        this.logout();
        throw new Error("Session expired. Please log in again.");
      }
      if (!response.ok) {
        const errorData = await response.json().catch(() => ({ detail: "Unknown server error" }));
        let message = `HTTP Error ${response.status}`;
        if (Array.isArray(errorData.detail)) {
          message = errorData.detail
            .map((e) => (e.msg || "").replace(/^Value error,\s*/i, ""))
            .filter(Boolean)
            .join(". ") || message;
        } else if (typeof errorData.detail === "string" && errorData.detail) {
          message = errorData.detail;
        }
        throw new Error(message);
      }
      return await response.json();
    } catch (err) {
      if (timeoutId) clearTimeout(timeoutId);
      if (err && err.name === "AbortError") {
        const timeoutErr = new Error("Server request timed out. Please ensure the local server and database are running.");
        console.error(`API Timeout on ${endpoint}:`, timeoutErr);
        throw timeoutErr;
      }
      console.error(`API Error on ${endpoint}:`, err);
      throw err;
    }
  }

  // Auth
  static login(usernameOrEmail, password) {
    return this.request("/auth/login", {
      method: "POST",
      body: JSON.stringify({ username_or_email: usernameOrEmail, password })
    });
  }

  static register(payload) {
    return this.request("/auth/register", {
      method: "POST",
      body: JSON.stringify(payload)
    });
  }

  static forgotPassword(emailOrUsername) {
    return this.request("/auth/forgot-password", {
      method: "POST",
      body: JSON.stringify({ email_or_username: emailOrUsername })
    });
  }

  static verifyResetOtp(emailOrUsername, code) {
    return this.request("/auth/verify-reset-otp", {
      method: "POST",
      body: JSON.stringify({ email_or_username: emailOrUsername, code })
    });
  }

  static resetPassword(payload) {
    return this.request("/auth/reset-password", {
      method: "POST",
      body: JSON.stringify(payload)
    });
  }

  static getProfile() {
    return this.request("/auth/me");
  }

  // Dashboard
  static getDashboardMetrics() {
    return this.request("/dashboard/metrics");
  }

  static getDashboardCharts() {
    return this.request("/dashboard/charts");
  }

  // Rooms & Reservations
  static getRooms(status = null) {
    return this.request(`/rooms/${status ? `?status=${status}` : ""}`);
  }

  static getRoomCategories() {
    return this.request("/rooms/categories");
  }

  static createRoom(payload) {
    return this.request("/rooms/", {
      method: "POST",
      body: JSON.stringify(payload)
    });
  }

  static deleteRoom(roomId) {
    return this.request(`/rooms/${roomId}`, {
      method: "DELETE"
    });
  }

  static updateRoomStatus(roomId, payload) {
    return this.request(`/rooms/${roomId}/status`, {
      method: "PATCH",
      body: JSON.stringify(payload)
    });
  }

  static checkInGuest(payload) {
    return this.request("/reservations/check-in", {
      method: "POST",
      body: JSON.stringify(payload)
    });
  }

  static getActiveBookings() {
    return this.request("/reservations/active");
  }

  static addRoomCharge(bookingId, payload) {
    return this.request(`/reservations/${bookingId}/charges`, {
      method: "POST",
      body: JSON.stringify(payload)
    });
  }

  static transferRoom(bookingId, newRoomId) {
    return this.request(`/reservations/${bookingId}/transfer?new_room_id=${encodeURIComponent(newRoomId)}`, {
      method: "POST"
    });
  }

  // Tables
  static getTables() {
    return this.request("/tables/");
  }

  static createTable(payload) {
    return this.request("/tables/", {
      method: "POST",
      body: JSON.stringify(payload)
    });
  }

  static deleteTable(tableId) {
    return this.request(`/tables/${tableId}`, {
      method: "DELETE"
    });
  }

  static updateTableStatus(tableId, status) {
    return this.request(`/tables/${tableId}/status?status=${encodeURIComponent(status)}`, {
      method: "PATCH"
    });
  }

  // Menu
  static getMenuCategories() {
    return this.request("/menu/categories");
  }

  static getMenuItems(categoryId = null) {
    return this.request(`/menu/items${categoryId ? `?category_id=${categoryId}` : ""}`);
  }

  static toggleItemAvailability(itemId, isAvailable) {
    return this.request(`/menu/items/${itemId}/availability?is_available=${isAvailable}`, {
      method: "PATCH"
    });
  }

  static getKitchenStations() {
    return this.request("/kitchen/stations");
  }

  static createMenuCategory(payload) {
    return this.request("/menu/categories", {
      method: "POST",
      body: JSON.stringify(payload)
    });
  }

  static createMenuItem(payload) {
    return this.request("/menu/items", {
      method: "POST",
      body: JSON.stringify(payload)
    });
  }

  static updateMenuItem(itemId, payload) {
    return this.request(`/menu/items/${itemId}`, {
      method: "PUT",
      body: JSON.stringify(payload)
    });
  }

  static deleteMenuItem(itemId) {
    return this.request(`/menu/items/${itemId}`, {
      method: "DELETE"
    });
  }

  // Diseases & Dietary Menu Rules
  static getDiseases() {
    return this.request("/diseases/");
  }

  static createDisease(payload) {
    return this.request("/diseases/", {
      method: "POST",
      body: JSON.stringify(payload)
    });
  }

  static updateDisease(diseaseId, payload) {
    return this.request(`/diseases/${diseaseId}`, {
      method: "PUT",
      body: JSON.stringify(payload)
    });
  }

  static deleteDisease(diseaseId) {
    return this.request(`/diseases/${diseaseId}`, {
      method: "DELETE"
    });
  }

  static updateDiseaseMenuRules(diseaseId, rules) {
    return this.request(`/diseases/${diseaseId}/menu-rules`, {
      method: "PUT",
      body: JSON.stringify({ rules })
    });
  }

  // Orders
  static getOrders(status = null, billRequested = null) {
    const params = new URLSearchParams();
    if (status) params.set("status", status);
    if (billRequested !== null && billRequested !== undefined) {
      params.set("bill_requested", String(billRequested));
    }
    const qs = params.toString();
    return this.request(`/orders/${qs ? `?${qs}` : ""}`);
  }

  static createOrder(payload) {
    return this.request("/orders/", {
      method: "POST",
      body: JSON.stringify(payload)
    });
  }

  static updateOrderStatus(orderId, status) {
    return this.request(`/orders/${orderId}/status?status=${status}`, {
      method: "PATCH"
    });
  }

  static requestBill(orderId) {
    return this.request(`/orders/${orderId}/bill-request`, {
      method: "POST"
    });
  }

  // Kitchen KDS
  static getKitchenTickets() {
    return this.request("/kitchen/orders");
  }

  static updateKitchenItemStatus(kitchenItemId, status) {
    return this.request(`/kitchen/items/${kitchenItemId}/status?status=${status}`, {
      method: "PATCH"
    });
  }

  // Billing & Folio
  static getBillRequests() {
    return this.request("/billing/bill-requests");
  }

  static getInvoices(params = {}) {
    const query = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => {
      if (v !== null && v !== undefined && v !== "") {
        query.set(k, String(v));
      }
    });
    const qs = query.toString();
    return this.request(`/billing/invoices${qs ? `?${qs}` : ""}`);
  }

  static getInvoice(invoiceId) {
    return this.request(`/billing/invoices/${invoiceId}`);
  }

  static getBillingPreview(params) {
    const query = new URLSearchParams(params).toString();
    return this.request(`/billing/preview?${query}`);
  }

  static createInvoice(payload) {
    return this.request("/billing/invoices", {
      method: "POST",
      body: JSON.stringify(payload)
    });
  }

  static recordPayment(payload) {
    return this.request("/billing/payments", {
      method: "POST",
      body: JSON.stringify(payload)
    });
  }

  static getThermalReceiptText(invoiceId) {
    return this.request(`/billing/invoices/${invoiceId}/receipt-text`);
  }

  // Inventory
  static getIngredients() {
    return this.request("/inventory/ingredients");
  }

  static getLowStockAlerts() {
    return this.request("/inventory/alerts/low-stock");
  }

  // Reports
  static getSalesReport(startDate, endDate) {
    return this.request(`/reports/sales?start_date=${startDate}&end_date=${endDate}`);
  }

  static getGstReport() {
    return this.request("/reports/tax-gst");
  }

  static getGstSettings() {
    return this.request("/billing/gst-settings");
  }

  static updateGstSettings(payload) {
    return this.request("/billing/gst-settings", {
      method: "PUT",
      body: JSON.stringify(payload)
    });
  }

  static getProfitLoss() {
    return this.request("/reports/profit-loss");
  }

  // Admin: Users & Customers
  static getUsers() {
    return this.request("/auth/users");
  }

  static getCustomers() {
    return this.request("/reservations/customers");
  }
}
