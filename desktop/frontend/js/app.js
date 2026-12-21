// Master Desktop Single Page Application Controller

const App = {
  currentUser: null,
  activeModule: "dashboard",

  init() {
    this.currentUser = ApiClient.getUser();
    const token = ApiClient.getToken();

    if (!token || !this.currentUser.user_id) {
      const renderAuthRoute = () => {
        if (window.location.hash === "#register") {
          this.renderRegister();
        } else if (window.location.hash === "#forgot-password") {
          this.renderForgotPassword();
        } else {
          this.renderLogin();
        }
      };
      renderAuthRoute();
      window.addEventListener("hashchange", () => {
        if (!ApiClient.getToken()) renderAuthRoute();
      });
    } else {
      this.activeModule = this.getDefaultModule();
      this.renderAppShell();
      socketClient.connect();
      this.setupSocketListeners();
      this.navigate(this.activeModule);
      this.refreshBillRequestsBadge();
      // Silently sync profile in background; keep session alive across offline restarts until logout
      ApiClient.getProfile()
        .then((profile) => {
          const prevRole = this.getUserRole();
          const updated = { ...this.currentUser, ...profile, user_id: profile.id || this.currentUser.user_id };
          this.currentUser = updated;
          ApiClient.setUser(updated);
          if (this.getUserRole() !== prevRole || !this.isModuleAllowed(this.activeModule)) {
            this.activeModule = this.isModuleAllowed(this.activeModule) ? this.activeModule : this.getDefaultModule();
            this.renderAppShell();
            this.navigate(this.activeModule);
            this.refreshBillRequestsBadge();
          }
        })
        .catch(() => {
          // Transient offline/network error keeps user logged in
        });
    }
  },

  setupSocketListeners() {
    socketClient.on("ORDER_CREATED", (data) => {
      if (this.isReceptionist() || this.isCashier()) return;
      this.showToast(`New Order #${data.order_number} received! (${data.table_number || data.room_number || "Takeaway"})`, "info");
      if (this.activeModule === "orders" || this.activeModule === "tables") {
        this.navigate(this.activeModule);
      }
    });

    socketClient.on("BILL_REQUESTED", (data) => {
      if (this.isReceptionist()) return;
      const destLabel = data.table_number
        ? `Table ${data.table_number}`
        : (data.room_number ? `Room ${data.room_number}` : (data.order_number || "Order"));
      const waiterLabel = data.requested_by_name || data.waiter_name || "Waiter";
      const amountLabel = data.total_paise ? ` (${this.formatPaise(data.total_paise)})` : "";
      this.showToast(`Bill transferred from ${waiterLabel}: ${destLabel}${amountLabel}`, "warning");
      this.refreshBillRequestsBadge();
      if (this.isCashier() && this.activeModule !== "billing") {
        this.showCashierTransferBanner(data);
      }
      if (this.activeModule === "tables" || this.activeModule === "billing" || this.activeModule === "orders") {
        this.navigate(this.activeModule);
      }
    });

    socketClient.on("INVOICE_GENERATED", () => {
      if (!this.isReceptionist()) {
        this.refreshBillRequestsBadge();
      }
      if (["billing", "room-bills", "tables", "orders", "rooms", "room-bookings", "room-status"].includes(this.activeModule)) {
        this.navigate(this.activeModule);
      }
    });

    socketClient.on("PAYMENT_RECORDED", () => {
      if (["billing", "room-bills", "reports"].includes(this.activeModule)) {
        this.navigate(this.activeModule);
      }
    });

    socketClient.on("ORDER_STATUS_CHANGED", () => {
      if (this.isReceptionist()) return;
      this.refreshBillRequestsBadge();
      if (this.activeModule === "billing" || this.activeModule === "tables" || this.activeModule === "orders") {
        this.navigate(this.activeModule);
      }
    });

    socketClient.on("DISH_READY", (data) => {
      if (this.isReceptionist() || this.isCashier()) return;
      const dest = data.table_number ? `Table ${data.table_number}` : (data.room_number ? `Room ${data.room_number}` : "Takeaway");
      const dish = data.food_item_name ? `${data.food_item_name} (x${data.quantity || 1})` : `Order #${data.order_number}`;
      this.showToast(`Dish is ready: ${dish} for ${dest}!`, "success");
      if (this.activeModule === "orders") {
        this.navigate("orders");
      }
    });

    socketClient.on("KITCHEN_ITEM_UPDATED", () => {
      if (this.isReceptionist() || this.isCashier()) return;
      if (this.activeModule === "orders") {
        this.navigate("orders");
      }
    });

    socketClient.on("ORDER_READY", (data) => {
      if (this.isReceptionist() || this.isCashier()) return;
      const dish = data.food_item_name ? `${data.food_item_name} — ` : "";
      this.showToast(`Dish is ready! ${dish}Order #${data.order_number} is READY for serving!`, "success");
      if (this.activeModule === "orders") {
        this.navigate("orders");
      }
    });
  },

  async refreshBillRequestsBadge() {
    if (!this.currentUser?.user_id || this.isReceptionist() || typeof ApiClient.getBillRequests !== "function") {
      return;
    }
    try {
      const requests = await ApiClient.getBillRequests();
      const list = Array.isArray(requests) ? requests : [];
      this._pendingBillRequests = list;
      this.updateBillingBadgeCount(list.length);
    } catch {
      // Ignore transient network errors
    }
  },

  updateBillingBadgeCount(count) {
    const badge = document.getElementById("billing-requests-badge");
    if (!badge) return;
    const n = Number(count || 0);
    if (n > 0) {
      badge.textContent = String(n);
      badge.style.display = "inline-flex";
    } else {
      badge.textContent = "0";
      badge.style.display = "none";
    }
  },

  showCashierTransferBanner(data) {
    const bannerHost = document.getElementById("cashier-alert-banner");
    if (!bannerHost) return;
    const destLabel = data.table_number
      ? `Table ${data.table_number}`
      : (data.room_number ? `Room ${data.room_number}` : (data.order_number || "Order"));
    const waiterLabel = data.requested_by_name || data.waiter_name || "Waiter";
    const totalStr = data.total_paise ? ` · ${this.formatPaise(data.total_paise)}` : "";
    const settleTarget = data.room_booking_id
      ? `{ room_booking_id: '${this.escapeHtml(data.room_booking_id)}' }`
      : `{ order_id: '${this.escapeHtml(data.order_id)}' }`;
    bannerHost.innerHTML = `
      <div class="cashier-alert-banner">
        <div>
          <strong>Incoming Bill Request from ${this.escapeHtml(waiterLabel)}:</strong>
          <span>${this.escapeHtml(destLabel)} (#${this.escapeHtml(data.order_number || "")})${this.escapeHtml(totalStr)}</span>
        </div>
        <div style="display:flex; gap:8px; align-items:center;">
          <button type="button" class="btn btn-accent btn-sm" onclick="App.navigate('billing'); App.showFolioModal(${settleTarget});">Settle Now</button>
          <button type="button" class="btn btn-outline btn-sm" onclick="App.navigate('billing')">View Queue</button>
        </div>
      </div>
    `;
  },

  formatPaise(paise) {
    if (!paise) return "₹0.00";
    return `₹${(paise / 100).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  },

  formatRupees(rupees) {
    const val = Number(rupees || 0);
    return `₹${val.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  },

  formatPaymentChannelLabel(label) {
    const raw = String(label || "").replace(/_/g, " ").trim();
    if (!raw) return "Other";
    if (raw.toUpperCase() === "UPI") return "UPI";
    return raw
      .toLowerCase()
      .split(/\s+/)
      .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
      .join(" ");
  },

  escapeHtml(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  },

  getUserInitials(name) {
    const cleaned = String(name || "").replace(/\([^)]*\)/g, "").trim();
    const parts = cleaned.split(/\s+/).filter(Boolean);
    if (parts.length === 0) return "U";
    if (parts.length === 1) return parts[0].charAt(0).toUpperCase();
    return (parts[0].charAt(0) + parts[1].charAt(0)).toUpperCase();
  },

  checkPasswordRules(password) {
    return {
      length: password.length >= 8,
      uppercase: /[A-Z]/.test(password),
      lowercase: /[a-z]/.test(password),
      number: /[0-9]/.test(password)
    };
  },

  renderPasswordRulesHtml(prefix = "rule") {
    const checkIconSvg = `
      <svg class="password-rule-icon" viewBox="0 0 16 16" fill="none" aria-hidden="true">
        <path d="M3.2 8.5L6.4 11.7L12.8 4.5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
      </svg>
    `;
    const rules = [
      { key: "length", label: "8+ chars" },
      { key: "uppercase", label: "Uppercase" },
      { key: "lowercase", label: "Lowercase" },
      { key: "number", label: "Number" }
    ];
    return `
      <div class="password-rules" aria-live="polite">
        ${rules.map((r) => `
          <div class="password-rule" id="${prefix}-${r.key}" data-rule="${r.key}">
            ${checkIconSvg}
            <span>${r.label}</span>
          </div>
        `).join("")}
      </div>
    `;
  },

  bindPasswordChecklist(passwordInputId, confirmInputId, confirmHintId, prefix = "rule") {
    const passwordInput = document.getElementById(passwordInputId);
    const confirmInput = document.getElementById(confirmInputId);
    const confirmHint = document.getElementById(confirmHintId);

    const updatePasswordChecklist = (highlightUnmet = false) => {
      const checks = this.checkPasswordRules(passwordInput.value);
      Object.entries(checks).forEach(([key, met]) => {
        const el = document.getElementById(`${prefix}-${key}`);
        if (!el) return;
        el.classList.toggle("met", met);
        el.classList.toggle("unmet-error", !met && highlightUnmet);
      });
      return Object.values(checks).every(Boolean);
    };

    const updateConfirmHint = () => {
      const pwd = passwordInput.value;
      const confirm = confirmInput.value;
      if (!confirm) {
        confirmHint.textContent = "";
        confirmHint.className = "field-hint";
        return true;
      }
      if (pwd === confirm) {
        confirmHint.textContent = "Passwords match";
        confirmHint.className = "field-hint success";
        return true;
      }
      confirmHint.textContent = "Passwords do not match";
      confirmHint.className = "field-hint error";
      return false;
    };

    passwordInput.addEventListener("input", () => {
      updatePasswordChecklist(false);
      if (confirmInput.value) updateConfirmHint();
    });
    confirmInput.addEventListener("input", updateConfirmHint);

    return { updatePasswordChecklist, updateConfirmHint, passwordInput, confirmInput };
  },

  getBrandLogoSvg() {
    return `
      <svg viewBox="0 0 32 32" fill="none" aria-hidden="true">
        <rect x="13" y="6.5" width="6" height="3" rx="1.5" fill="#172B4D"/>
        <path d="M6 20.5C6 14.977 10.477 10.5 16 10.5C21.523 10.5 26 14.977 26 20.5H6Z" fill="#172B4D"/>
        <rect x="4" y="22.5" width="24" height="3" rx="1.5" fill="#D6A85F"/>
      </svg>
    `;
  },

  renderAuthHeader(title, subtitle) {
    return `
      <div class="auth-brand">
        <div class="auth-logo" aria-hidden="true">
          ${this.getBrandLogoSvg()}
        </div>
        <h2 class="auth-title">${title}</h2>
        <p class="auth-subtitle">${subtitle}</p>
      </div>
    `;
  },

  renderAuthTabs(activeTab) {
    return `
      <div class="auth-tabs" role="tablist">
        <button type="button" class="auth-tab ${activeTab === "login" ? "active" : ""}" id="tab-login">Login</button>
        <button type="button" class="auth-tab ${activeTab === "register" ? "active" : ""}" id="tab-register">Create Account</button>
      </div>
    `;
  },

  bindPasswordToggle(btnId, inputId) {
    const btn = document.getElementById(btnId);
    const input = document.getElementById(inputId);
    if (!btn || !input) return;
    btn.addEventListener("click", () => {
      const isPassword = input.type === "password";
      input.type = isPassword ? "text" : "password";
      btn.textContent = isPassword ? "Hide" : "Show";
      btn.setAttribute("aria-label", isPassword ? "Hide password" : "Show password");
    });
  },

  renderLogin(noticeMessage = "", prefillIdentifier = "") {
    if (window.location.hash === "#register" || window.location.hash === "#forgot-password") {
      history.replaceState(null, "", "#login");
    }
    const root = document.getElementById("root");
    root.innerHTML = `
      <div class="auth-screen">
        <div class="auth-card">
          ${this.renderAuthHeader("Welcome Back", "Login to manage hotel rooms, dining, and billing.")}
          ${this.renderAuthTabs("login")}
          ${noticeMessage ? `<div id="login-notice" class="auth-success" style="display:block;">${this.escapeHtml(noticeMessage)}</div>` : ""}
          <form id="login-form">
            <div class="form-group">
              <label class="form-label" for="login-username">Email Address</label>
              <input type="text" id="login-username" class="form-control" placeholder="Enter your Email" value="${this.escapeHtml(prefillIdentifier)}" required autocomplete="email" />
            </div>
            <div class="form-group">
              <div class="auth-label-row">
                <label class="form-label" for="login-password">Password</label>
                <button type="button" class="auth-link-btn" id="go-to-forgot-password">Forgot password?</button>
              </div>
              <div class="password-input-wrap">
                <input type="password" id="login-password" class="form-control" placeholder="Enter your Password" required autocomplete="current-password" />
                <button type="button" id="toggle-login-password" class="password-toggle-btn" aria-label="Show password">Show</button>
              </div>
            </div>
            <div id="login-error" class="auth-error"></div>
            <button type="submit" id="login-submit-btn" class="btn btn-primary auth-submit-btn">Login to Account</button>
            <div class="auth-footer-switch">
              New staff member? <button type="button" class="auth-link-btn" id="go-to-register">Create an account</button>
            </div>
          </form>
        </div>
      </div>
    `;

    this.bindPasswordToggle("toggle-login-password", "login-password");
    document.getElementById("tab-register").addEventListener("click", () => this.renderRegister());
    document.getElementById("go-to-register").addEventListener("click", () => this.renderRegister());
    document.getElementById("go-to-forgot-password").addEventListener("click", () => {
      const typed = document.getElementById("login-username").value.trim();
      this.renderForgotPassword(typed);
    });

    document.getElementById("login-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const u = document.getElementById("login-username").value.trim();
      const p = document.getElementById("login-password").value;
      const errEl = document.getElementById("login-error");
      const submitBtn = document.getElementById("login-submit-btn");
      errEl.style.display = "none";
      submitBtn.disabled = true;
      submitBtn.textContent = "Logging In...";

      try {
        const res = await ApiClient.login(u, p);
        ApiClient.setSession(res);
        window.location.hash = "";
        window.location.reload();
      } catch (err) {
        errEl.innerText = err.message || "Invalid credentials";
        errEl.style.display = "block";
        submitBtn.disabled = false;
        submitBtn.textContent = "Login to Account";
      }
    });
  },

  renderForgotPassword(prefillIdentifier = "") {
    if (window.location.hash !== "#forgot-password") {
      history.replaceState(null, "", "#forgot-password");
    }
    const root = document.getElementById("root");
    root.innerHTML = `
      <div class="auth-screen">
        <div class="auth-card">
          ${this.renderAuthHeader("Reset Password", "Enter your email or username to receive a 6-digit verification code.")}
          <form id="forgot-request-form" novalidate>
            <div class="form-group">
              <label class="form-label" for="forgot-identifier">Email Address or Username</label>
              <input type="text" id="forgot-identifier" class="form-control" placeholder="Enter your Email or Username" value="${this.escapeHtml(prefillIdentifier)}" required autocomplete="email" />
            </div>
            <div id="forgot-request-error" class="auth-error"></div>
            <button type="submit" id="forgot-request-btn" class="btn btn-primary auth-submit-btn">Send Reset Code</button>
          </form>

          <form id="forgot-verify-form" style="display:none;" novalidate>
            <div id="forgot-delivery-info" class="auth-info"></div>
            <div class="form-group">
              <label class="form-label" for="reset-code">Verification Code (OTP)</label>
              <input type="text" id="reset-code" class="form-control" placeholder="Enter 6-digit code" maxlength="6" inputmode="numeric" required autocomplete="one-time-code" />
            </div>
            <div id="forgot-verify-error" class="auth-error"></div>
            <button type="submit" id="forgot-verify-btn" class="btn btn-primary auth-submit-btn">Verify OTP</button>
            <div class="auth-footer-switch" style="margin-top:12px;">
              Need another code? <button type="button" class="auth-link-btn" id="resend-reset-code">Request a new code</button>
            </div>
          </form>

          <form id="forgot-reset-form" style="display:none;" novalidate>
            <div id="forgot-verified-info" class="auth-success" style="display:block;">OTP verified. Please set your new password.</div>
            <div class="form-group">
              <label class="form-label" for="reset-new-password">New Password</label>
              <div class="password-input-wrap">
                <input type="password" id="reset-new-password" class="form-control" placeholder="Create a strong password" required autocomplete="new-password" />
                <button type="button" id="toggle-reset-password" class="password-toggle-btn" aria-label="Show password">Show</button>
              </div>
              ${this.renderPasswordRulesHtml("reset-rule")}
            </div>
            <div class="form-group">
              <label class="form-label" for="reset-confirm-password">Confirm New Password</label>
              <div class="password-input-wrap">
                <input type="password" id="reset-confirm-password" class="form-control" placeholder="Re-enter your new password" required autocomplete="new-password" />
                <button type="button" id="toggle-reset-confirm" class="password-toggle-btn" aria-label="Show password">Show</button>
              </div>
              <div id="reset-confirm-hint" class="field-hint"></div>
            </div>
            <div id="forgot-reset-error" class="auth-error"></div>
            <button type="submit" id="forgot-reset-btn" class="btn btn-primary auth-submit-btn">Reset Password</button>
          </form>

          <div class="auth-footer-switch">
            Remember your password? <button type="button" class="auth-link-btn" id="back-to-login">Back to Login</button>
          </div>
        </div>
      </div>
    `;

    let activeIdentifier = prefillIdentifier.trim();
    let verifiedCode = "";
    const subtitleEl = document.querySelector(".auth-subtitle");
    const requestForm = document.getElementById("forgot-request-form");
    const verifyForm = document.getElementById("forgot-verify-form");
    const resetForm = document.getElementById("forgot-reset-form");
    const deliveryInfo = document.getElementById("forgot-delivery-info");

    this.bindPasswordToggle("toggle-reset-password", "reset-new-password");
    this.bindPasswordToggle("toggle-reset-confirm", "reset-confirm-password");
    const checklist = this.bindPasswordChecklist(
      "reset-new-password",
      "reset-confirm-password",
      "reset-confirm-hint",
      "reset-rule"
    );

    document.getElementById("back-to-login").addEventListener("click", () => {
      this.renderLogin("", activeIdentifier);
    });

    document.getElementById("resend-reset-code").addEventListener("click", () => {
      verifyForm.style.display = "none";
      resetForm.style.display = "none";
      requestForm.style.display = "block";
      verifiedCode = "";
      if (subtitleEl) subtitleEl.textContent = "Enter your email or username to receive a 6-digit verification code.";
      document.getElementById("forgot-request-error").style.display = "none";
      document.getElementById("forgot-verify-error").style.display = "none";
      document.getElementById("forgot-identifier").value = activeIdentifier;
    });

    requestForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      const identifier = document.getElementById("forgot-identifier").value.trim();
      const errEl = document.getElementById("forgot-request-error");
      const btn = document.getElementById("forgot-request-btn");
      errEl.style.display = "none";

      if (!identifier) {
        errEl.innerText = "Please enter your email address or username.";
        errEl.style.display = "block";
        return;
      }

      btn.disabled = true;
      btn.textContent = "Sending Code...";
      try {
        const res = await ApiClient.forgotPassword(identifier);
        activeIdentifier = identifier;
        verifiedCode = "";
        requestForm.style.display = "none";
        resetForm.style.display = "none";
        verifyForm.style.display = "block";
        if (subtitleEl) subtitleEl.textContent = "Enter the 6-digit verification code sent to your email.";

        if (res.delivery_mode === "local" && res.reset_code) {
          deliveryInfo.innerHTML = `
            <div>${this.escapeHtml(res.message)}</div>
            <div class="auth-reset-code-badge">${this.escapeHtml(res.reset_code)}</div>
          `;
        } else {
          deliveryInfo.textContent = res.message;
        }
        deliveryInfo.style.display = "block";
        document.getElementById("reset-code").value = "";
        document.getElementById("forgot-verify-error").style.display = "none";
        document.getElementById("reset-code").focus();
      } catch (err) {
        errEl.innerText = err.message || "Could not process password reset request.";
        errEl.style.display = "block";
      } finally {
        btn.disabled = false;
        btn.textContent = "Send Reset Code";
      }
    });

    verifyForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      const code = document.getElementById("reset-code").value.trim();
      const errEl = document.getElementById("forgot-verify-error");
      const btn = document.getElementById("forgot-verify-btn");
      errEl.style.display = "none";

      if (!/^\d{6}$/.test(code)) {
        errEl.innerText = "Please enter the 6-digit verification code.";
        errEl.style.display = "block";
        return;
      }

      btn.disabled = true;
      btn.textContent = "Verifying OTP...";
      try {
        await ApiClient.verifyResetOtp(activeIdentifier, code);
        verifiedCode = code;
        verifyForm.style.display = "none";
        resetForm.style.display = "block";
        if (subtitleEl) subtitleEl.textContent = "Create a strong new password for your account.";
        document.getElementById("forgot-reset-error").style.display = "none";
        checklist.passwordInput.focus();
      } catch (err) {
        errEl.innerText = err.message || "Invalid or expired verification code.";
        errEl.style.display = "block";
      } finally {
        btn.disabled = false;
        btn.textContent = "Verify OTP";
      }
    });

    resetForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      const errEl = document.getElementById("forgot-reset-error");
      const btn = document.getElementById("forgot-reset-btn");
      const newPassword = checklist.passwordInput.value;
      const confirmPassword = checklist.confirmInput.value;
      errEl.style.display = "none";

      if (!checklist.updatePasswordChecklist(true)) {
        errEl.innerText = "Password must meet all 4 requirements: 8+ chars, Uppercase, Lowercase, and Number.";
        errEl.style.display = "block";
        checklist.passwordInput.focus();
        return;
      }
      if (newPassword !== confirmPassword) {
        checklist.updateConfirmHint();
        errEl.innerText = "Passwords do not match.";
        errEl.style.display = "block";
        checklist.confirmInput.focus();
        return;
      }

      btn.disabled = true;
      btn.textContent = "Resetting Password...";
      try {
        const res = await ApiClient.resetPassword({
          email_or_username: activeIdentifier,
          code: verifiedCode,
          new_password: newPassword
        });
        this.renderLogin(res.message || "Password reset successfully. Please log in.", activeIdentifier);
      } catch (err) {
        errEl.innerText = err.message || "Failed to reset password.";
        errEl.style.display = "block";
        btn.disabled = false;
        btn.textContent = "Reset Password";
      }
    });
  },

  renderRegister() {
    if (window.location.hash !== "#register") {
      history.replaceState(null, "", "#register");
    }
    const root = document.getElementById("root");
    root.innerHTML = `
      <div class="auth-screen">
        <div class="auth-card auth-card-register">
          ${this.renderAuthHeader("Create an Account", "Join our hospitality platform to manage rooms, orders, and billing.")}
          ${this.renderAuthTabs("register")}
          <form id="register-form" novalidate>
            <div class="auth-grid-2">
              <div class="form-group">
                <label class="form-label" for="reg-fullname">Full Name</label>
                <input type="text" id="reg-fullname" class="form-control" placeholder="e.g. Priya Sharma" required autocomplete="name" />
              </div>
              <div class="form-group">
                <label class="form-label" for="reg-username">Username</label>
                <input type="text" id="reg-username" class="form-control" placeholder="e.g. priya_sharma" required autocomplete="username" />
              </div>
            </div>

            <div class="form-group">
              <label class="form-label" for="reg-email">Email Address</label>
              <input type="email" id="reg-email" class="form-control" placeholder="priya@gmail.com" required autocomplete="email" />
            </div>

            <div class="auth-grid-2">
              <div class="form-group">
                <label class="form-label" for="reg-phone">Phone Number <span style="font-weight:400; color:var(--text-muted);">(Optional)</span></label>
                <input type="tel" id="reg-phone" class="form-control" placeholder="9876543210" autocomplete="tel" />
              </div>
              <div class="form-group">
                <label class="form-label" for="reg-role">Staff Role</label>
                <select id="reg-role" class="form-control" required>
                  <option value="receptionist" selected>Receptionist</option>
                  <option value="cashier">Cashier</option>
                  <option value="waiter">Waiter</option>
                  <option value="chef">Chef</option>
                </select>
              </div>
            </div>

            <div class="form-group">
              <label class="form-label" for="reg-password">Password</label>
              <div class="password-input-wrap">
                <input type="password" id="reg-password" class="form-control" placeholder="Create a strong password" required autocomplete="new-password" />
                <button type="button" id="toggle-reg-password" class="password-toggle-btn" aria-label="Show password">Show</button>
              </div>
              ${this.renderPasswordRulesHtml("rule")}
            </div>

            <div class="form-group">
              <label class="form-label" for="reg-confirm-password">Confirm Password</label>
              <div class="password-input-wrap">
                <input type="password" id="reg-confirm-password" class="form-control" placeholder="Re-enter your password" required autocomplete="new-password" />
                <button type="button" id="toggle-reg-confirm" class="password-toggle-btn" aria-label="Show password">Show</button>
              </div>
              <div id="confirm-password-hint" class="field-hint"></div>
            </div>

            <div id="register-error" class="auth-error"></div>
            <button type="submit" id="register-submit-btn" class="btn btn-primary auth-submit-btn">Create Account</button>

            <div class="auth-footer-switch">
              Already have an account? <button type="button" class="auth-link-btn" id="go-to-login">Login</button>
            </div>
          </form>
        </div>
      </div>
    `;

    this.bindPasswordToggle("toggle-reg-password", "reg-password");
    this.bindPasswordToggle("toggle-reg-confirm", "reg-confirm-password");

    document.getElementById("tab-login").addEventListener("click", () => this.renderLogin());
    document.getElementById("go-to-login").addEventListener("click", () => this.renderLogin());

    const {
      updatePasswordChecklist,
      updateConfirmHint,
      passwordInput,
      confirmInput
    } = this.bindPasswordChecklist("reg-password", "reg-confirm-password", "confirm-password-hint", "rule");

    document.getElementById("register-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const errEl = document.getElementById("register-error");
      const submitBtn = document.getElementById("register-submit-btn");
      errEl.style.display = "none";

      const fullName = document.getElementById("reg-fullname").value.trim();
      const username = document.getElementById("reg-username").value.trim();
      const email = document.getElementById("reg-email").value.trim();
      const phone = document.getElementById("reg-phone").value.trim();
      const roleName = document.getElementById("reg-role").value;
      const password = passwordInput.value;
      const confirmPassword = confirmInput.value;

      if (fullName.length < 2) {
        errEl.innerText = "Please enter your full name (at least 2 characters).";
        errEl.style.display = "block";
        return;
      }
      if (!/^[a-zA-Z0-9_.-]{3,50}$/.test(username)) {
        errEl.innerText = "Username must be 3-50 characters using letters, numbers, '.', '-', or '_'.";
        errEl.style.display = "block";
        return;
      }
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
        errEl.innerText = "Please enter a valid email address.";
        errEl.style.display = "block";
        return;
      }

      const allRulesMet = updatePasswordChecklist(true);
      if (!allRulesMet) {
        errEl.innerText = "Password must meet all 4 requirements: 8+ chars, Uppercase, Lowercase, and Number.";
        errEl.style.display = "block";
        passwordInput.focus();
        return;
      }

      if (password !== confirmPassword) {
        updateConfirmHint();
        errEl.innerText = "Passwords do not match.";
        errEl.style.display = "block";
        confirmInput.focus();
        return;
      }

      submitBtn.disabled = true;
      submitBtn.textContent = "Creating Account...";

      try {
        const res = await ApiClient.register({
          full_name: fullName,
          username,
          email,
          phone: phone || null,
          role_name: roleName,
          password
        });
        ApiClient.setSession(res);
        window.location.hash = "";
        window.location.reload();
      } catch (err) {
        errEl.innerText = err.message || "Registration failed. Please check your details.";
        errEl.style.display = "block";
        submitBtn.disabled = false;
        submitBtn.textContent = "Create Account";
      }
    });
  },

  getUserRole() {
    return String(this.currentUser?.role || "").toLowerCase();
  },

  isAdmin() {
    return this.getUserRole() === "admin";
  },

  isReceptionist() {
    return this.getUserRole() === "receptionist";
  },

  isCashier() {
    return this.getUserRole() === "cashier";
  },

  getDefaultModule() {
    if (this.isReceptionist()) return "rooms";
    if (this.isCashier()) return "billing";
    return "dashboard";
  },

  getNavItems() {
    const roomsIcon = `<svg class="nav-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 7v11"/><path d="M21 18V9a2 2 0 0 0-2-2H5"/><path d="M3 14h18"/><path d="M7 10v-1a2 2 0 0 1 4 0v1"/></svg>`;
    const bookingsIcon = `<svg class="nav-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>`;
    const roomStatusIcon = `<svg class="nav-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 11l3 3L22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/></svg>`;
    const roomBillsIcon = `<svg class="nav-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="5" width="20" height="14" rx="2"/><line x1="2" y1="10" x2="22" y2="10"/></svg>`;
    const cashierNavItems = [
      {
        id: "billing",
        label: "Billing &amp; Invoices",
        title: "Folio Engine, Combined Billing & Invoices",
        icon: roomBillsIcon
      },
      {
        id: "inventory",
        label: "Inventory &amp; Stock",
        title: "Raw Materials, Ingredients & Stock Tracking",
        icon: `<svg class="nav-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z"/><path d="m3.3 7 8.7 5 8.7-5"/><path d="M12 22V12"/></svg>`
      },
      {
        id: "reports",
        label: "Reports &amp; GST",
        title: "Financial Reports & GST Tax Filings",
        icon: `<svg class="nav-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 3v18h18"/><path d="m19 9-5 5-4-4-3 3"/></svg>`
      }
    ];

    if (this.isReceptionist()) {
      return [
        { id: "rooms", label: "Hotel Rooms", title: "Hotel Room Directory & Front Desk Matrix", icon: roomsIcon },
        { id: "room-bookings", label: "Room Bookings", title: "Active Room Bookings & Guest Stays", icon: bookingsIcon },
        { id: "room-status", label: "Room Status", title: "Housekeeping, Room Status & Tariffs", icon: roomStatusIcon },
        { id: "room-bills", label: "Room Bills", title: "Hotel Room Folios & Saved Room Bills", icon: roomBillsIcon }
      ];
    }

    if (this.isCashier()) {
      return cashierNavItems;
    }

    return [
      {
        id: "dashboard",
        label: "Dashboard",
        title: "Executive & Operational Dashboard",
        icon: `<svg class="nav-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="7" height="9" rx="1"/><rect x="14" y="3" width="7" height="5" rx="1"/><rect x="14" y="12" width="7" height="9" rx="1"/><rect x="3" y="16" width="7" height="5" rx="1"/></svg>`
      },
      {
        id: "orders",
        label: "Order Management",
        title: "Live Restaurant & Room Service Orders",
        icon: `<svg class="nav-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 5H7a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2"/><rect x="9" y="3" width="6" height="4" rx="1"/><path d="M9 12h6"/><path d="M9 16h4"/></svg>`
      },
      {
        id: "tables",
        label: "Floor &amp; Tables",
        title: "Restaurant Floor Plan & Table Occupancy",
        icon: `<svg class="nav-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 10h18"/><path d="M10 4v16"/></svg>`
      },
      { id: "rooms", label: "Hotel Rooms", title: "Hotel Room Directory & Front Desk Matrix", icon: roomsIcon },
      {
        id: "menu",
        label: "Food Menu",
        title: "Menu Catalog & Item Pricing",
        icon: `<svg class="nav-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H20v20H6.5a2.5 2.5 0 0 1 0-5H20"/><path d="M8 7h8"/><path d="M8 11h6"/></svg>`
      },
      ...cashierNavItems,
      ...(this.isAdmin() ? [{
        id: "users-customers",
        label: "Users &amp; Customers",
        title: "Staff Users & Guest Customers Directory",
        icon: `<svg class="nav-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>`
      }] : [])
    ];
  },

  isModuleAllowed(module) {
    return this.getNavItems().some((item) => item.id === module);
  },

  renderAppShell() {
    const root = document.getElementById("root");
    const fullName = this.currentUser.full_name || "User";
    const safeName = this.escapeHtml(fullName);
    const safeRole = this.escapeHtml(this.currentUser.role || "staff");
    const initials = this.escapeHtml(this.getUserInitials(fullName));
    const navItems = this.getNavItems();
    const initialModule = this.isModuleAllowed(this.activeModule) ? this.activeModule : this.getDefaultModule();
    const initialTitle = navItems.find((item) => item.id === initialModule)?.title || "Smart Hotel System";
    root.innerHTML = `
      <div id="app-container">
        <!-- Sidebar -->
        <aside class="sidebar">
          <div class="brand-section">
            <div class="brand-icon" aria-hidden="true">${this.getBrandLogoSvg()}</div>
            <div>
              <div class="brand-title">Smart Hotel System</div>
              <div class="brand-subtitle">${this.isReceptionist() ? "Front Desk & Rooms" : (this.isCashier() ? "Billing & Accounts" : "Hotel & Restaurant")}</div>
            </div>
          </div>
          <nav class="nav-menu">
            ${this.isReceptionist() ? `<div class="nav-divider">Room Management</div>` : (this.isCashier() ? `<div class="nav-divider">Cashier Desk</div>` : "")}
            ${navItems.map((item) => `
              <div class="nav-item ${item.id === initialModule ? "active" : ""}" onclick="App.navigate('${item.id}')" id="nav-${item.id}">
                ${item.icon}
                <span>${item.label}</span>
                ${item.id === "billing" ? `<span class="nav-badge" id="billing-requests-badge" style="display:none;">0</span>` : ""}
              </div>
            `).join("")}
          </nav>
          <div class="user-profile-section">
            <div class="user-avatar" aria-hidden="true">${initials}</div>
            <div class="user-details">
              <div class="user-name" title="${safeName}">${safeName}</div>
              <span class="user-role-badge">${safeRole}</span>
            </div>
            <button class="logout-btn" onclick="ApiClient.logout()" title="Logout" aria-label="Logout">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/>
                <polyline points="16 17 21 12 16 7"/>
                <line x1="21" y1="12" x2="9" y2="12"/>
              </svg>
            </button>
          </div>
        </aside>

        <!-- Main Viewport -->
        <main class="main-viewport">
          <header class="top-header">
            <div class="header-title" id="page-title">${this.escapeHtml(initialTitle)}</div>
            <div class="header-actions">
              <div class="system-status-indicator" id="system-status-badge">
                <span class="pulse-dot"></span> Local Server Live
              </div>
              <button class="btn btn-outline" onclick="App.refreshCurrentView()">
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                  <path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/>
                  <path d="M3 3v5h5"/>
                  <path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16"/>
                  <path d="M16 16h5v5"/>
                </svg>
                <span>Refresh</span>
              </button>
            </div>
          </header>
          <div id="cashier-alert-banner"></div>
          <section class="view-content" id="view-content">
            <!-- Dynamic module content injected here -->
          </section>
        </main>
      </div>

      <!-- Shared Modal Dialog Container -->
      <div class="modal-overlay" id="main-modal">
        <div class="modal-content" id="modal-container"></div>
      </div>
      <!-- Toast Container -->
      <div id="toast-container" style="position:fixed; top:76px; right:24px; z-index:9999; display:flex; flex-direction:column; gap:8px; pointer-events:none; max-width:min(420px, calc(100vw - 48px));"></div>
    `;
  },

  navigate(module) {
    if (!this.isModuleAllowed(module)) {
      module = this.getDefaultModule();
    }
    this.activeModule = module;
    document.querySelectorAll(".nav-item").forEach((el) => el.classList.remove("active"));
    const activeNav = document.getElementById(`nav-${module}`);
    if (activeNav) activeNav.classList.add("active");

    const pageTitle = document.getElementById("page-title");
    const matchedNav = this.getNavItems().find((item) => item.id === module);
    if (pageTitle) pageTitle.innerText = matchedNav?.title || "Smart Hotel System";
    if (module === "billing") {
      const bannerHost = document.getElementById("cashier-alert-banner");
      if (bannerHost) bannerHost.innerHTML = "";
    }

    switch (module) {
      case "dashboard": this.renderDashboardView(); break;
      case "orders": this.renderOrdersView(); break;
      case "tables": this.renderTablesView(); break;
      case "rooms": this.renderRoomsView(); break;
      case "room-bookings": this.renderRoomBookingsView(); break;
      case "room-status": this.renderRoomStatusView(); break;
      case "room-bills": this.renderRoomBillsView(); break;
      case "menu": this.renderMenuView(); break;
      case "billing": this.renderBillingView(); break;
      case "inventory": this.renderInventoryView(); break;
      case "reports": this.renderReportsView(); break;
      case "users-customers": this.renderUsersCustomersView(); break;
    }
  },

  refreshCurrentView() {
    this.navigate(this.activeModule);
    this.showToast("View refreshed with authoritative database state", "info");
  },

  // 1. DASHBOARD MODULE
  async renderDashboardView() {
    const container = document.getElementById("view-content");
    container.innerHTML = `<div style="text-align:center; padding:40px;">Loading live database telemetry...</div>`;

    try {
      const metrics = await ApiClient.getDashboardMetrics();
      const charts = await ApiClient.getDashboardCharts();
      const dailyPoints = charts.daily_revenue_7_days || [];
      const maxDailyRevenue = Math.max(...dailyPoints.map((pt) => Number(pt.value || 0)), 1);
      const paymentPoints = charts.payment_methods_breakdown || [];
      const totalPaymentValue = paymentPoints.reduce((sum, pt) => sum + Number(pt.value || 0), 0);

      container.innerHTML = `
        <div class="metrics-grid">
          <div class="metric-card">
            <span class="metric-title">Total Revenue Today</span>
            <div class="metric-value">${this.formatPaise(metrics.total_revenue_today_paise)}</div>
            <div class="metric-footer">Restaurant: ${this.formatPaise(metrics.restaurant_revenue_paise)} | Hotel: ${this.formatPaise(metrics.hotel_revenue_paise)}</div>
          </div>
          <div class="metric-card">
            <span class="metric-title">Room Occupancy</span>
            <div class="metric-value">${metrics.occupancy_rate_percent}%</div>
            <div class="metric-footer">${metrics.occupied_rooms} Occupied · ${metrics.available_rooms} Available · ${metrics.reserved_rooms} Reserved</div>
          </div>
          <div class="metric-card">
            <span class="metric-title">Active Food Orders</span>
            <div class="metric-value">${metrics.total_food_orders}</div>
            <div class="metric-footer">${metrics.completed_orders} Completed · ${metrics.pending_orders} In Kitchen/Serving</div>
          </div>
          <div class="metric-card">
            <span class="metric-title">Today's Expenses</span>
            <div class="metric-value" style="color:var(--danger);">${this.formatPaise(metrics.today_expenses_paise)}</div>
            <div class="metric-footer">Est. Net Profit: <b style="color:var(--success); margin-left:4px;">${this.formatPaise(metrics.estimated_net_profit_paise)}</b></div>
          </div>
        </div>

        <!-- 7-Day Revenue Trend & Category Breakdown -->
        <div class="dashboard-charts-grid">
          <div class="card">
            <div class="card-header">
              <span class="card-title">Recent 7-Day Revenue Trend (₹)</span>
            </div>
            <div class="revenue-chart">
              ${dailyPoints.map((pt) => {
                const val = Number(pt.value || 0);
                const isZero = val <= 0;
                const barHeight = isZero ? 4 : Math.max(12, Math.round((val / maxDailyRevenue) * 132));
                const formattedShort = isZero ? "₹0" : `₹${val.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
                const safeLabel = this.escapeHtml(pt.label);
                return `
                  <div class="revenue-bar-col" title="${safeLabel}: ${this.formatRupees(val)}">
                    <span class="revenue-bar-value ${isZero ? "" : "has-value"}">${formattedShort}</span>
                    <div class="revenue-bar-track">
                      <div class="revenue-bar-fill ${isZero ? "is-zero" : ""}" style="${isZero ? "" : `height:${barHeight}px;`}"></div>
                    </div>
                    <span class="revenue-bar-label">${safeLabel}</span>
                  </div>
                `;
              }).join("")}
            </div>
          </div>

          <div class="card">
            <div class="card-header">
              <span class="card-title">Payment Channels</span>
            </div>
            <div class="payment-channels-list">
              ${paymentPoints.length === 0
                ? `<div style="color:var(--text-muted); font-size:13px; text-align:center;">No payment records yet.</div>`
                : paymentPoints.map((pt) => {
                    const val = Number(pt.value || 0);
                    const pct = totalPaymentValue > 0 ? Math.round((val / totalPaymentValue) * 100) : 0;
                    const barWidth = totalPaymentValue > 0 ? Math.max(4, (val / totalPaymentValue) * 100) : 0;
                    return `
                      <div class="payment-channel-row">
                        <div class="payment-channel-header">
                          <span class="payment-channel-name">
                            <span>${this.escapeHtml(this.formatPaymentChannelLabel(pt.label))}</span>
                            <span class="payment-channel-pct">${pct}%</span>
                          </span>
                          <span class="payment-channel-amount">${this.formatRupees(val)}</span>
                        </div>
                        <div class="payment-channel-track">
                          <div class="payment-channel-fill" style="width:${barWidth.toFixed(1)}%;"></div>
                        </div>
                      </div>
                    `;
                  }).join("")}
            </div>
          </div>
        </div>
      `;
    } catch (err) {
      container.innerHTML = `<div style="color:var(--danger); padding:20px;">Failed to load metrics: ${err.message}</div>`;
    }
  },

  // 2. ORDER MANAGEMENT MODULE
  async renderOrdersView() {
    const container = document.getElementById("view-content");
    container.innerHTML = `<div style="text-align:center; padding:40px;">Fetching orders...</div>`;

    try {
      const orders = await ApiClient.getOrders();
      container.innerHTML = `
        <div class="card">
          <div class="card-header">
            <span class="card-title">Live Orders (${orders.length})</span>
          </div>
          <div class="table-responsive">
            <table class="data-table">
              <thead>
                <tr>
                  <th>Order #</th>
                  <th>Type</th>
                  <th>Destination</th>
                  <th>Waiter</th>
                  <th>Items Summary</th>
                  <th>Total</th>
                  <th>Status</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                ${orders.length === 0 ? `
                  <tr>
                    <td colspan="8" style="text-align:center; color:var(--text-muted); padding:28px;">No orders found.</td>
                  </tr>
                ` : orders.map((ord) => `
                  <tr>
                    <td><b>${this.escapeHtml(ord.order_number)}</b></td>
                    <td><span class="badge badge-neutral">${this.escapeHtml(ord.order_type.replace('_', ' '))}</span></td>
                    <td><b>${ord.table_number ? 'Table ' + this.escapeHtml(ord.table_number) : (ord.room_number ? 'Room ' + this.escapeHtml(ord.room_number) : 'Takeaway')}</b></td>
                    <td>${this.escapeHtml(ord.waiter_name)}</td>
                    <td>${ord.items.map(i => `${this.escapeHtml(i.item_name)} (x${i.quantity})${i.item_status === 'ready' && ord.status !== 'served' && ord.status !== 'completed' ? ' <span class="badge badge-success">Dish is ready</span>' : ''}`).join(", ")}</td>
                    <td><b>${this.formatPaise(ord.total_paise)}</b></td>
                    <td>
                      <span class="badge ${ord.status === 'ready' ? 'badge-success' : (ord.status === 'preparing' ? 'badge-warning' : 'badge-info')}">
                        ${ord.status === 'ready' ? 'Dish is ready' : this.escapeHtml(ord.status)}
                      </span>
                      ${ord.bill_requested && ord.status !== 'completed' && ord.status !== 'cancelled' ? `
                        <span class="badge badge-warning" style="margin-left:4px;">Bill Transferred</span>
                      ` : ''}
                    </td>
                    <td>
                      <div style="display:flex; gap:6px; flex-wrap:wrap;">
                        ${ord.status !== 'completed' && ord.status !== 'cancelled' && !ord.bill_requested && ord.order_type !== 'room_service' ? `
                          <button type="button" class="btn btn-accent btn-sm" onclick="App.requestOrderBill('${this.escapeHtml(ord.id)}')">Send to Cashier</button>
                        ` : ''}
                        ${ord.status !== 'completed' && ord.status !== 'cancelled' ? `
                          <button type="button" class="btn btn-outline btn-sm" onclick="App.updateOrderStatus('${this.escapeHtml(ord.id)}', 'completed')">Complete</button>
                        ` : ''}
                      </div>
                    </td>
                  </tr>
                `).join("")}
              </tbody>
            </table>
          </div>
        </div>
      `;
    } catch (err) {
      container.innerHTML = `<div style="color:var(--danger);">Error: ${this.escapeHtml(err.message)}</div>`;
    }
  },

  async updateOrderStatus(orderId, status) {
    try {
      await ApiClient.updateOrderStatus(orderId, status);
      this.showToast(`Order status updated to ${status}`, "success");
      this.refreshBillRequestsBadge();
      this.navigate(this.activeModule);
    } catch (err) {
      this.showToast(`Failed to update order: ${err.message}`, "danger");
    }
  },

  async requestOrderBill(orderId) {
    try {
      const res = await ApiClient.requestBill(orderId);
      this.showToast(res.message || "Bill transferred to Cashier.", "success");
      this.refreshBillRequestsBadge();
      this.navigate(this.activeModule);
    } catch (err) {
      this.showToast(`Failed to transfer bill: ${err.message}`, "danger");
    }
  },

  // 3. TABLE MANAGEMENT MODULE
  async renderTablesView() {
    const container = document.getElementById("view-content");
    container.innerHTML = `<div style="text-align:center; padding:40px;">Loading floor plan...</div>`;

    try {
      const tables = await ApiClient.getTables();
      const isAdmin = this.isAdmin();
      container.innerHTML = `
        <div class="card">
          <div class="card-header">
            <span class="card-title">Restaurant Floor Map (${tables.length} Tables)</span>
            <div style="display:flex; align-items:center; gap:16px; flex-wrap:wrap;">
              <div style="display:flex; gap:12px; font-size:12px;">
                <span style="color:#22C55E;">● Available</span>
                <span style="color:#EF4444;">● Occupied</span>
                <span style="color:#F59E0B;">● Waiting for Bill</span>
              </div>
              ${isAdmin ? `<button type="button" class="btn btn-primary btn-sm" onclick="App.showAddTableModal()">+ Add Table</button>` : ""}
            </div>
          </div>
          <div style="padding:20px;">
            <div class="floor-grid">
              ${tables.map((t) => `
                <div class="grid-card ${t.status}" onclick="App.onTableClick('${t.id}', '${t.status}', '${t.active_order_id || ''}')">
                  <div style="display:flex; justify-content:space-between; align-items:center;">
                    <b style="font-size:16px;">${this.escapeHtml(t.table_number)}</b>
                    <span class="badge badge-neutral">${this.escapeHtml(t.category)}</span>
                  </div>
                  <div style="font-size:12px; color:var(--text-muted);">Capacity: ${t.seating_capacity} Guests</div>
                  <div style="margin-top:auto; display:flex; align-items:center; justify-content:space-between; gap:8px; font-size:12px; font-weight:600;">
                    <span>
                      ${t.status === 'occupied' ? `<span style="color:var(--danger);">Occupied: ${this.formatPaise(t.running_total_paise)}</span>` : 
                        (t.status === 'waiting_bill' ? `<span style="color:var(--warning);">Waiting Bill: ${this.formatPaise(t.running_total_paise)}</span>` : 
                        `<span style="color:var(--success);">Available</span>`)}
                    </span>
                    ${isAdmin && t.status === 'available' ? `
                      <button type="button" class="btn btn-danger-outline btn-sm" style="padding:3px 8px; font-size:11px;" onclick="event.stopPropagation(); App.confirmRemoveTable('${this.escapeHtml(t.id)}', '${this.escapeHtml(t.table_number)}')">Remove</button>
                    ` : ""}
                  </div>
                </div>
              `).join("")}
            </div>
          </div>
        </div>
      `;
    } catch (err) {
      container.innerHTML = `<div style="color:var(--danger);">Error: ${err.message}</div>`;
    }
  },

  async onTableClick(tableId, status, activeOrderId) {
    if (activeOrderId) {
      this.showFolioModal({ order_id: activeOrderId });
    } else {
      this.showToast("Table is currently available for walk-in guests or reservations.", "info");
    }
  },

  showConfirmRemoveModal({ title, message, confirmLabel = "Remove", onConfirm }) {
    const modal = document.getElementById("main-modal");
    const container = document.getElementById("modal-container");
    modal.style.display = "flex";

    container.innerHTML = `
      <div class="modal-header">
        <b>${this.escapeHtml(title)}</b>
        <button type="button" style="border:none; background:none; font-size:20px; cursor:pointer;" onclick="App.closeModal()">✕</button>
      </div>
      <div class="modal-body">
        <p style="margin:0; font-size:14px; color:var(--text-secondary); line-height:1.5;">${this.escapeHtml(message)}</p>
      </div>
      <div class="modal-footer">
        <button type="button" class="btn btn-outline" onclick="App.closeModal()">Cancel</button>
        <button type="button" id="confirm-remove-btn" class="btn btn-danger-outline" style="font-weight:600;">${this.escapeHtml(confirmLabel)}</button>
      </div>
    `;

    const btn = document.getElementById("confirm-remove-btn");
    btn.addEventListener("click", async () => {
      btn.disabled = true;
      btn.textContent = "Removing...";
      try {
        await onConfirm();
      } finally {
        btn.disabled = false;
        btn.textContent = confirmLabel;
      }
    });
  },

  confirmRemoveTable(tableId, tableNumber) {
    if (!this.isAdmin()) {
      this.showToast("Only admins can remove tables.", "warning");
      return;
    }
    this.showConfirmRemoveModal({
      title: `Remove Table ${tableNumber}`,
      message: `Are you sure you want to remove table "${tableNumber}" from the restaurant floor plan?`,
      confirmLabel: "Remove Table",
      onConfirm: async () => {
        try {
          await ApiClient.deleteTable(tableId);
          this.closeModal();
          this.showToast(`Table '${tableNumber}' removed`, "success");
          this.renderTablesView();
        } catch (err) {
          this.showToast(err.message || "Failed to remove table", "danger");
        }
      }
    });
  },

  confirmRemoveRoom(roomId, roomNumber) {
    if (!this.isAdmin()) {
      this.showToast("Only admins can remove rooms.", "warning");
      return;
    }
    this.showConfirmRemoveModal({
      title: `Remove Room ${roomNumber}`,
      message: `Are you sure you want to remove Room ${roomNumber} from the hotel directory?`,
      confirmLabel: "Remove Room",
      onConfirm: async () => {
        try {
          await ApiClient.deleteRoom(roomId);
          this.closeModal();
          this.showToast(`Room ${roomNumber} removed`, "success");
          this.renderRoomsView();
        } catch (err) {
          this.showToast(err.message || "Failed to remove room", "danger");
        }
      }
    });
  },

  showAddTableModal() {
    if (!this.isAdmin()) {
      this.showToast("Only admins can add tables.", "warning");
      return;
    }

    const modal = document.getElementById("main-modal");
    const container = document.getElementById("modal-container");
    modal.style.display = "flex";

    container.innerHTML = `
      <div class="modal-header">
        <b>Add New Restaurant Table</b>
        <button type="button" style="border:none; background:none; font-size:20px; cursor:pointer;" onclick="App.closeModal()">✕</button>
      </div>
      <form id="add-table-form">
        <div class="modal-body">
          <div class="form-group">
            <label class="form-label" for="new-table-number">Table Number *</label>
            <input type="text" id="new-table-number" class="form-control" required maxlength="20" placeholder="e.g. T-07, VIP-02" />
          </div>
          <div style="display:grid; grid-template-columns:1fr 1fr; gap:12px;">
            <div class="form-group">
              <label class="form-label" for="new-table-capacity">Seating Capacity *</label>
              <input type="number" id="new-table-capacity" class="form-control" required min="1" max="30" value="4" />
            </div>
            <div class="form-group">
              <label class="form-label" for="new-table-category">Zone / Category *</label>
              <select id="new-table-category" class="form-control" required>
                <option value="indoor">Indoor</option>
                <option value="outdoor">Outdoor</option>
                <option value="rooftop">Rooftop</option>
                <option value="vip">VIP</option>
              </select>
            </div>
          </div>
        </div>
        <div class="modal-footer">
          <button type="button" class="btn btn-outline" onclick="App.closeModal()">Cancel</button>
          <button type="submit" class="btn btn-primary">Create Table</button>
        </div>
      </form>
    `;

    document.getElementById("add-table-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const tableNumber = document.getElementById("new-table-number").value.trim().toUpperCase();
      const seatingCapacity = parseInt(document.getElementById("new-table-capacity").value, 10);
      const category = document.getElementById("new-table-category").value;

      if (!tableNumber) {
        this.showToast("Table number is required.", "warning");
        return;
      }

      try {
        await ApiClient.createTable({
          table_number: tableNumber,
          seating_capacity: Number.isFinite(seatingCapacity) && seatingCapacity > 0 ? seatingCapacity : 4,
          category
        });
        this.closeModal();
        this.showToast(`Table '${tableNumber}' added to floor plan`, "success");
        this.renderTablesView();
      } catch (err) {
        this.showToast(err.message || "Failed to create table", "danger");
      }
    });
  },

  // 4. HOTEL ROOM MANAGEMENT MODULE
  getRoomStatusMeta(status) {
    const map = {
      available: { label: "Available", badge: "badge-success", color: "var(--success)" },
      occupied: { label: "Occupied", badge: "badge-danger", color: "var(--danger)" },
      reserved: { label: "Reserved", badge: "badge-info", color: "var(--info)" },
      cleaning: { label: "Housekeeping", badge: "badge-neutral", color: "var(--text-muted)" },
      maintenance: { label: "Maintenance", badge: "badge-warning", color: "var(--warning)" }
    };
    return map[status] || { label: status || "Unknown", badge: "badge-neutral", color: "var(--text-muted)" };
  },

  async renderRoomsView() {
    const container = document.getElementById("view-content");
    container.innerHTML = `<div style="text-align:center; padding:40px;">Loading room matrix...</div>`;

    try {
      const [rooms, categories, activeBookings] = await Promise.all([
        ApiClient.getRooms(),
        ApiClient.getRoomCategories(),
        ApiClient.getActiveBookings()
      ]);

      const bookingByRoomId = {};
      activeBookings.forEach((b) => {
        if (b.room?.id) bookingByRoomId[b.room.id] = b;
      });

      const prev = this._roomState || {};
      this._roomState = {
        rooms,
        categories,
        activeBookings,
        bookingByRoomId,
        search: prev.search || "",
        floorFilter: prev.floorFilter || "",
        statusFilter: prev.statusFilter || "",
        categoryFilter: prev.categoryFilter || ""
      };

      const floors = [...new Set(rooms.map((r) => r.floor))].sort((a, b) => a - b);
      const availableCount = rooms.filter((r) => r.status === "available").length;
      const occupiedCount = rooms.filter((r) => r.status === "occupied").length;
      const housekeepingCount = rooms.filter((r) => r.status === "cleaning" || r.status === "maintenance").length;

      container.innerHTML = `
        <div class="metrics-grid">
          <div class="metric-card">
            <span class="metric-title">Total Hotel Rooms</span>
            <div class="metric-value">${rooms.length}</div>
            <div class="metric-footer">${categories.length} Room Categories across ${floors.length} Floors</div>
          </div>
          <div class="metric-card">
            <span class="metric-title">Available for Check-In</span>
            <div class="metric-value" style="color:var(--success);">${availableCount}</div>
            <div class="metric-footer">Ready for immediate allocation</div>
          </div>
          <div class="metric-card">
            <span class="metric-title">Occupied Rooms</span>
            <div class="metric-value" style="color:var(--danger);">${occupiedCount}</div>
            <div class="metric-footer">${activeBookings.length} Active Guest Stay${activeBookings.length === 1 ? "" : "s"}</div>
          </div>
          <div class="metric-card">
            <span class="metric-title">Housekeeping &amp; Maintenance</span>
            <div class="metric-value" style="color:var(--warning);">${housekeepingCount}</div>
            <div class="metric-footer">Rooms pending turnover or servicing</div>
          </div>
        </div>

        <div class="card">
          <div class="card-header">
            <div>
              <span class="card-title">Front Desk Room Matrix (${rooms.length} Rooms)</span>
              <div style="font-size:12px; color:var(--text-muted); margin-top:2px;">
                Click an available room to check in a guest, an occupied room to manage stay &amp; folio, or a housekeeping room to update status.
              </div>
            </div>
            <div style="display:flex; gap:8px; align-items:center;">
              ${this.isAdmin() ? `<button type="button" class="btn btn-outline" onclick="App.showAddRoomModal()">+ Add Room</button>` : ""}
              <button class="btn btn-primary" onclick="App.showCheckInModal()">+ Check-in Guest</button>
            </div>
          </div>
          <div class="filter-bar">
            <input
              type="text"
              id="room-search-input"
              class="form-control"
              style="max-width:220px;"
              placeholder="Search room # or guest..."
              value="${this.escapeHtml(this._roomState.search)}"
            />
            <select id="room-floor-filter" class="form-control" style="max-width:150px;">
              <option value="">All Floors</option>
              ${floors.map((f) => `<option value="${f}" ${String(this._roomState.floorFilter) === String(f) ? "selected" : ""}>Floor ${f}</option>`).join("")}
            </select>
            <select id="room-status-filter" class="form-control" style="max-width:170px;">
              <option value="">All Statuses</option>
              ${["available", "occupied", "reserved", "cleaning", "maintenance"].map((st) => `
                <option value="${st}" ${this._roomState.statusFilter === st ? "selected" : ""}>${this.getRoomStatusMeta(st).label}</option>
              `).join("")}
            </select>
            <select id="room-category-filter" class="form-control" style="max-width:200px;">
              <option value="">All Categories</option>
              ${categories.map((c) => `
                <option value="${this.escapeHtml(c.id)}" ${this._roomState.categoryFilter === c.id ? "selected" : ""}>${this.escapeHtml(c.name)}</option>
              `).join("")}
            </select>
          </div>
          <div style="padding:20px;" id="room-matrix-grid-wrap"></div>
        </div>
      `;

      document.getElementById("room-search-input").addEventListener("input", (e) => {
        this._roomState.search = e.target.value;
        this.renderRoomMatrixGrid();
      });
      document.getElementById("room-floor-filter").addEventListener("change", (e) => {
        this._roomState.floorFilter = e.target.value;
        this.renderRoomMatrixGrid();
      });
      document.getElementById("room-status-filter").addEventListener("change", (e) => {
        this._roomState.statusFilter = e.target.value;
        this.renderRoomMatrixGrid();
      });
      document.getElementById("room-category-filter").addEventListener("change", (e) => {
        this._roomState.categoryFilter = e.target.value;
        this.renderRoomMatrixGrid();
      });

      this.renderRoomMatrixGrid();
    } catch (err) {
      container.innerHTML = `<div style="color:var(--danger); padding:20px;">Error: ${this.escapeHtml(err.message)}</div>`;
    }
  },

  async showAddRoomModal() {
    if (!this.isAdmin()) {
      this.showToast("Only admins can add rooms.", "warning");
      return;
    }

    let categories = this._roomState?.categories || [];
    if (!categories.length) {
      try {
        categories = await ApiClient.getRoomCategories();
      } catch (err) {
        this.showToast(`Failed to load room categories: ${err.message}`, "danger");
        return;
      }
    }

    if (!categories.length) {
      this.showToast("No room categories found. Please create a room category first.", "warning");
      return;
    }

    const modal = document.getElementById("main-modal");
    const container = document.getElementById("modal-container");
    modal.style.display = "flex";

    container.innerHTML = `
      <div class="modal-header">
        <b>Add New Hotel Room</b>
        <button type="button" style="border:none; background:none; font-size:20px; cursor:pointer;" onclick="App.closeModal()">✕</button>
      </div>
      <form id="add-room-form">
        <div class="modal-body">
          <div style="display:grid; grid-template-columns:1fr 1fr; gap:12px;">
            <div class="form-group">
              <label class="form-label" for="new-room-number">Room Number *</label>
              <input type="text" id="new-room-number" class="form-control" required maxlength="20" placeholder="e.g. 104, 302" />
            </div>
            <div class="form-group">
              <label class="form-label" for="new-room-floor">Floor *</label>
              <input type="number" id="new-room-floor" class="form-control" required min="0" max="100" value="1" />
            </div>
          </div>
          <div class="form-group">
            <label class="form-label" for="new-room-category">Room Category *</label>
            <select id="new-room-category" class="form-control" required>
              ${categories.map((c) => `
                <option value="${this.escapeHtml(c.id)}">${this.escapeHtml(c.name)} (${this.formatPaise(c.base_price_paise)}/night)</option>
              `).join("")}
            </select>
          </div>
          <div class="form-group">
            <label class="form-label" for="new-room-notes">Notes (Optional)</label>
            <input type="text" id="new-room-notes" class="form-control" placeholder="e.g. Corner room, Balcony view" />
          </div>
        </div>
        <div class="modal-footer">
          <button type="button" class="btn btn-outline" onclick="App.closeModal()">Cancel</button>
          <button type="submit" class="btn btn-primary">Create Room</button>
        </div>
      </form>
    `;

    document.getElementById("add-room-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const roomNumber = document.getElementById("new-room-number").value.trim().toUpperCase();
      const floor = parseInt(document.getElementById("new-room-floor").value, 10);
      const categoryId = document.getElementById("new-room-category").value;
      const notes = document.getElementById("new-room-notes").value.trim();

      if (!roomNumber) {
        this.showToast("Room number is required.", "warning");
        return;
      }

      try {
        await ApiClient.createRoom({
          room_number: roomNumber,
          floor: Number.isFinite(floor) ? floor : 1,
          category_id: categoryId,
          notes: notes || null
        });
        this.closeModal();
        this.showToast(`Room '${roomNumber}' added to directory`, "success");
        this.renderRoomsView();
      } catch (err) {
        this.showToast(err.message || "Failed to create room", "danger");
      }
    });
  },

  renderRoomMatrixGrid() {
    const wrap = document.getElementById("room-matrix-grid-wrap");
    if (!wrap || !this._roomState) return;

    const { rooms, bookingByRoomId, search, floorFilter, statusFilter, categoryFilter } = this._roomState;
    const q = search.trim().toLowerCase();

    const filtered = rooms.filter((r) => {
      if (floorFilter && String(r.floor) !== String(floorFilter)) return false;
      if (statusFilter && r.status !== statusFilter) return false;
      if (categoryFilter && r.category_id !== categoryFilter) return false;
      if (!q) return true;
      const booking = bookingByRoomId[r.id];
      const haystack = `${r.room_number} ${r.category?.name || ""} ${booking?.customer?.name || ""} ${booking?.booking_code || ""}`.toLowerCase();
      return haystack.includes(q);
    });

    if (filtered.length === 0) {
      wrap.innerHTML = `<div style="text-align:center; padding:32px; color:var(--text-muted);">No rooms match the selected filters.</div>`;
      return;
    }

    wrap.innerHTML = `
      <div class="room-grid">
        ${filtered.map((r) => {
          const meta = this.getRoomStatusMeta(r.status);
          const booking = bookingByRoomId[r.id];
          const ratePaise = r.category ? r.category.base_price_paise : 250000;
          return `
            <div class="grid-card ${this.escapeHtml(r.status)}" onclick="App.onRoomClick('${this.escapeHtml(r.id)}', '${this.escapeHtml(r.status)}', '${this.escapeHtml(r.room_number)}')">
              <div style="display:flex; justify-content:space-between; align-items:center; gap:6px;">
                <b style="font-size:18px;">Room ${this.escapeHtml(r.room_number)}</b>
                <span class="badge badge-neutral">Floor ${r.floor}</span>
              </div>
              <div style="font-size:12px; color:var(--text-muted);">${this.escapeHtml(r.category ? r.category.name : "Deluxe")}</div>
              ${booking ? `
                <div style="font-size:12px; color:var(--primary); font-weight:600;">
                  ${this.escapeHtml(booking.customer?.name || "Guest")}
                  <span style="display:block; font-size:11px; font-weight:500; color:var(--text-muted);">${this.escapeHtml(booking.booking_code)}</span>
                </div>
              ` : ""}
              <div style="margin-top:auto; display:flex; align-items:center; justify-content:space-between; gap:8px; font-size:12px; font-weight:600; flex-wrap:wrap;">
                <span style="color:${meta.color};">● ${this.escapeHtml(meta.label)}${r.status === "available" ? ` (${this.formatPaise(ratePaise)}/night)` : ""}</span>
                <div style="display:flex; align-items:center; gap:6px;">
                  ${r.status === "cleaning" || r.status === "maintenance" ? `
                    <button type="button" class="btn btn-primary btn-sm" style="padding:4px 8px; font-size:11px;" onclick="event.stopPropagation(); App.quickMarkRoomAvailable('${this.escapeHtml(r.id)}', '${this.escapeHtml(r.room_number)}')">Mark Available</button>
                  ` : ""}
                  ${this.isAdmin() && r.status !== "occupied" && r.status !== "reserved" ? `
                    <button type="button" class="btn btn-danger-outline btn-sm" style="padding:3px 8px; font-size:11px;" onclick="event.stopPropagation(); App.confirmRemoveRoom('${this.escapeHtml(r.id)}', '${this.escapeHtml(r.room_number)}')">Remove</button>
                  ` : ""}
                </div>
              </div>
            </div>
          `;
        }).join("")}
      </div>
    `;
  },

  async onRoomClick(roomId, status, roomNumber) {
    if (status === "occupied") {
      const activeBookings = await ApiClient.getActiveBookings();
      const b = activeBookings.find((x) => x.room.id === roomId);
      if (b) {
        this.showFolioModal({ room_booking_id: b.id });
      } else {
        this.showRoomStatusModal(roomId);
      }
    } else if (status === "available") {
      this.showCheckInModal(roomId);
    } else {
      this.showRoomStatusModal(roomId);
    }
  },

  // 4B. ROOM BOOKINGS & GUEST STAYS MODULE
  async renderRoomBookingsView() {
    const container = document.getElementById("view-content");
    container.innerHTML = `<div style="text-align:center; padding:40px;">Loading active room bookings...</div>`;

    try {
      const [bookings, rooms] = await Promise.all([
        ApiClient.getActiveBookings(),
        ApiClient.getRooms()
      ]);

      this._roomBookingsState = {
        bookings,
        rooms,
        search: this._roomBookingsState?.search || ""
      };

      const totalAdvancePaise = bookings.reduce((sum, b) => sum + Number(b.advance_paid_paise || 0), 0);
      const availableRoomsCount = rooms.filter((r) => r.status === "available").length;

      container.innerHTML = `
        <div class="metrics-grid">
          <div class="metric-card">
            <span class="metric-title">Active Room Stays</span>
            <div class="metric-value">${bookings.length}</div>
            <div class="metric-footer">Currently checked-in guests</div>
          </div>
          <div class="metric-card">
            <span class="metric-title">Advance Deposits Held</span>
            <div class="metric-value" style="color:var(--success);">${this.formatPaise(totalAdvancePaise)}</div>
            <div class="metric-footer">Across active room bookings</div>
          </div>
          <div class="metric-card">
            <span class="metric-title">Available Rooms</span>
            <div class="metric-value" style="color:var(--info);">${availableRoomsCount}</div>
            <div class="metric-footer">Ready for new check-in or transfer</div>
          </div>
        </div>

        <div class="card">
          <div class="card-header">
            <div>
              <span class="card-title">Active Room Bookings &amp; Stays (${bookings.length})</span>
              <div style="font-size:12px; color:var(--text-muted); margin-top:2px;">
                Manage guest stays, incidental room charges, room transfers, and live room folios.
              </div>
            </div>
            <button class="btn btn-primary" onclick="App.showCheckInModal()">+ Check-in Guest</button>
          </div>
          <div class="filter-bar">
            <input
              type="text"
              id="room-bookings-search"
              class="form-control"
              style="max-width:280px;"
              placeholder="Search booking #, room #, guest or phone..."
              value="${this.escapeHtml(this._roomBookingsState.search)}"
            />
          </div>
          <div id="room-bookings-table-wrap"></div>
        </div>
      `;

      document.getElementById("room-bookings-search").addEventListener("input", (e) => {
        this._roomBookingsState.search = e.target.value;
        this.renderRoomBookingsTable();
      });

      this.renderRoomBookingsTable();
    } catch (err) {
      container.innerHTML = `<div style="color:var(--danger); padding:20px;">Error: ${this.escapeHtml(err.message)}</div>`;
    }
  },

  renderRoomBookingsTable() {
    const wrap = document.getElementById("room-bookings-table-wrap");
    if (!wrap || !this._roomBookingsState) return;

    const q = this._roomBookingsState.search.trim().toLowerCase();
    const filtered = this._roomBookingsState.bookings.filter((b) => {
      if (!q) return true;
      const haystack = `${b.booking_code} ${b.room?.room_number || ""} ${b.room?.category?.name || ""} ${b.customer?.name || ""} ${b.customer?.phone || ""}`.toLowerCase();
      return haystack.includes(q);
    });

    if (filtered.length === 0) {
      wrap.innerHTML = `
        <div style="padding:36px 20px; text-align:center; color:var(--text-muted);">
          ${this._roomBookingsState.bookings.length === 0 ? "No active room bookings right now." : "No active room bookings match your search."}
        </div>
      `;
      return;
    }

    wrap.innerHTML = `
      <div class="table-responsive">
        <table class="data-table">
          <thead>
            <tr>
              <th>Booking #</th>
              <th>Room</th>
              <th>Guest Details</th>
              <th>Check-In / Expected Out</th>
              <th>Occupancy</th>
              <th>Tariff / Night</th>
              <th>Advance Paid</th>
              <th>Room Actions</th>
            </tr>
          </thead>
          <tbody>
            ${filtered.map((b) => `
              <tr>
                <td><b>${this.escapeHtml(b.booking_code)}</b></td>
                <td>
                  <b>Room ${this.escapeHtml(b.room?.room_number || "-")}</b>
                  <div style="font-size:11px; color:var(--text-muted);">${this.escapeHtml(b.room?.category?.name || "Standard")} · Floor ${b.room?.floor ?? "-"}</div>
                </td>
                <td>
                  <div style="font-weight:600; color:var(--primary);">${this.escapeHtml(b.customer?.name || "Guest")}</div>
                  <div style="font-size:11px; color:var(--text-muted);">${this.escapeHtml(b.customer?.phone || "-")}</div>
                </td>
                <td>
                  <div>In: ${new Date(b.check_in_time).toLocaleDateString()}</div>
                  <div style="font-size:11px; color:var(--text-muted);">Out: ${new Date(b.expected_check_out_time).toLocaleDateString()}</div>
                </td>
                <td>
                  <div>${b.adults_count} Adult${b.adults_count === 1 ? "" : "s"}${b.children_count ? `, ${b.children_count} Child${b.children_count === 1 ? "" : "ren"}` : ""}</div>
                  ${(b.male_count || b.female_count) ? `<div style="font-size:11px; color:var(--text-muted);">${b.male_count || 0} Male, ${b.female_count || 0} Female</div>` : ""}
                </td>
                <td><b>${this.formatPaise(b.daily_rate_paise)}</b></td>
                <td><span style="color:var(--success); font-weight:600;">${this.formatPaise(b.advance_paid_paise)}</span></td>
                <td>
                  <div style="display:flex; gap:6px; flex-wrap:wrap;">
                    <button class="btn btn-accent btn-sm" onclick="App.showCheckOutModal('${this.escapeHtml(b.id)}')">Check Out</button>
                    <button class="btn btn-primary btn-sm" onclick="App.showFolioModal({ room_booking_id: '${this.escapeHtml(b.id)}' })">Room Folio</button>
                    <button class="btn btn-outline btn-sm" onclick="App.showRoomChargeModal('${this.escapeHtml(b.id)}')">+ Charge</button>
                    <button class="btn btn-outline btn-sm" onclick="App.showTransferRoomModal('${this.escapeHtml(b.id)}')">Transfer</button>
                  </div>
                </td>
              </tr>
            `).join("")}
          </tbody>
        </table>
      </div>
    `;
  },

  // 4C. HOUSEKEEPING, ROOM STATUS & TARIFFS MODULE
  async renderRoomStatusView() {
    const container = document.getElementById("view-content");
    container.innerHTML = `<div style="text-align:center; padding:40px;">Loading room status &amp; tariffs...</div>`;

    try {
      const [rooms, categories] = await Promise.all([
        ApiClient.getRooms(),
        ApiClient.getRoomCategories()
      ]);

      this._roomStatusList = rooms;

      container.innerHTML = `
        <div class="card">
          <div class="card-header">
            <div>
              <span class="card-title">Room Housekeeping &amp; Availability Status (${rooms.length} Rooms)</span>
              <div style="font-size:12px; color:var(--text-muted); margin-top:2px;">
                Update housekeeping readiness, reservations, maintenance notes, and room availability.
              </div>
            </div>
          </div>
          <div class="table-responsive">
            <table class="data-table">
              <thead>
                <tr>
                  <th>Room #</th>
                  <th>Floor</th>
                  <th>Category</th>
                  <th>Nightly Rate</th>
                  <th>Status</th>
                  <th>Notes</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                ${rooms.map((r) => {
                  const meta = this.getRoomStatusMeta(r.status);
                  const ratePaise = r.category ? r.category.base_price_paise : 250000;
                  return `
                    <tr>
                      <td><b>Room ${this.escapeHtml(r.room_number)}</b></td>
                      <td>Floor ${r.floor}</td>
                      <td>${this.escapeHtml(r.category?.name || "Standard")}</td>
                      <td><b>${this.formatPaise(ratePaise)}</b></td>
                      <td><span class="badge ${meta.badge}">${this.escapeHtml(meta.label)}</span></td>
                      <td style="color:var(--text-muted); font-size:12px;">${this.escapeHtml(r.notes || "—")}</td>
                      <td>
                        <div style="display:flex; gap:6px; flex-wrap:wrap;">
                          ${r.status === "cleaning" || r.status === "maintenance" ? `
                            <button class="btn btn-primary btn-sm" onclick="App.quickMarkRoomAvailable('${this.escapeHtml(r.id)}', '${this.escapeHtml(r.room_number)}')">Mark Available</button>
                          ` : ""}
                          ${r.status !== "occupied" ? `
                            <button class="btn btn-outline btn-sm" onclick="App.showRoomStatusModal('${this.escapeHtml(r.id)}')">Update Status</button>
                          ` : `
                            <button class="btn btn-outline btn-sm" onclick="App.onRoomClick('${this.escapeHtml(r.id)}', 'occupied', '${this.escapeHtml(r.room_number)}')">View Stay</button>
                          `}
                        </div>
                      </td>
                    </tr>
                  `;
                }).join("")}
              </tbody>
            </table>
          </div>
        </div>

        <div class="card">
          <div class="card-header">
            <span class="card-title">Room Categories &amp; Tariff Schedule (${categories.length})</span>
          </div>
          <div class="table-responsive">
            <table class="data-table">
              <thead>
                <tr>
                  <th>Category</th>
                  <th>Code</th>
                  <th>Base Rate / Night</th>
                  <th>GST %</th>
                  <th>Max Occupancy</th>
                  <th>Facilities</th>
                </tr>
              </thead>
              <tbody>
                ${categories.map((c) => `
                  <tr>
                    <td>
                      <div style="font-weight:600; color:var(--primary);">${this.escapeHtml(c.name)}</div>
                      ${c.description ? `<div style="font-size:11px; color:var(--text-muted); margin-top:2px;">${this.escapeHtml(c.description)}</div>` : ""}
                    </td>
                    <td><span class="badge badge-neutral">${this.escapeHtml(c.code)}</span></td>
                    <td><b>${this.formatPaise(c.base_price_paise)}</b></td>
                    <td>${c.tax_rate_percent}%</td>
                    <td>${c.max_adults} Adults, ${c.max_children} Child${c.max_children === 1 ? "" : "ren"}</td>
                    <td>
                      <div class="tag-list">
                        ${(c.facilities || []).map((f) => `<span class="tag-pill" style="background:#F1F5F9; color:#334155;">${this.escapeHtml(f)}</span>`).join("")}
                      </div>
                    </td>
                  </tr>
                `).join("")}
              </tbody>
            </table>
          </div>
        </div>
      `;
    } catch (err) {
      container.innerHTML = `<div style="color:var(--danger); padding:20px;">Error: ${this.escapeHtml(err.message)}</div>`;
    }
  },

  async quickMarkRoomAvailable(roomId, roomNumber) {
    try {
      await ApiClient.updateRoomStatus(roomId, { status: "available" });
      this.showToast(`Room ${roomNumber} marked Available`, "success");
      this.navigate(this.activeModule);
    } catch (err) {
      this.showToast(err.message || "Failed to update room status", "danger");
    }
  },

  async markRoomAvailableFromCheckout(roomId, roomNumber) {
    const btn = document.getElementById("receipt-mark-available-btn");
    if (btn) {
      btn.disabled = true;
      btn.textContent = "Updating...";
    }
    try {
      await ApiClient.updateRoomStatus(roomId, { status: "available" });
      this.showToast(`Room ${roomNumber} marked Available`, "success");
      if (btn) {
        btn.textContent = "✓ Room Available";
      }
      this.navigate(this.activeModule);
    } catch (err) {
      this.showToast(err.message || "Failed to update room status", "danger");
      if (btn) {
        btn.disabled = false;
        btn.textContent = "✓ Mark Room Available";
      }
    }
  },

  async markTableAvailableFromBilling(tableId, tableNumber) {
    const btn = document.getElementById("receipt-mark-table-available-btn");
    if (btn) {
      btn.disabled = true;
      btn.textContent = "Updating...";
    }
    try {
      await ApiClient.updateTableStatus(tableId, "available");
      this.showToast(`Table ${tableNumber || ""} marked Available`.trim(), "success");
      if (btn) {
        btn.textContent = "✓ Table Available";
      }
      this.navigate(this.activeModule);
    } catch (err) {
      this.showToast(err.message || "Failed to update table status", "danger");
      if (btn) {
        btn.disabled = false;
        btn.textContent = "✓ Mark Table Available";
      }
    }
  },

  // 5. MENU MANAGEMENT MODULE (Unified Food Menu + Disease & Menu Administration)
  async renderMenuView() {
    await this.renderMenuCatalogWorkspace();
  },

  async toggleItem(id, newState) {
    try {
      await ApiClient.toggleItemAvailability(id, newState);
      this.renderMenuCatalogWorkspace({ silent: true });
    } catch (err) {
      this.showToast(`Failed to update availability: ${err.message}`, "danger");
    }
  },

  async renderMenuCatalogWorkspace(options = {}) {
    const container = document.getElementById("view-content");
    const silent = Boolean(options.silent) && Boolean(document.getElementById("admin-menu-details-card"));
    if (!silent) {
      container.innerHTML = `<div style="text-align:center; padding:40px;">Loading menu catalog and disease rules...</div>`;
    }

    try {
      const [diseases, items, categories, stations] = await Promise.all([
        ApiClient.getDiseases(),
        ApiClient.getMenuItems(),
        ApiClient.getMenuCategories(),
        ApiClient.getKitchenStations()
      ]);

      const prev = this._adminState || {};
      const selectedStillExists = prev.selectedDiseaseId && diseases.some((d) => d.id === prev.selectedDiseaseId);
      this._adminState = {
        diseases,
        items,
        categories,
        stations,
        selectedDiseaseId: selectedStillExists ? prev.selectedDiseaseId : "",
        diseaseRuleFilter: prev.diseaseRuleFilter || "all",
        menuSearch: prev.menuSearch || "",
        menuCategoryFilter: prev.menuCategoryFilter || ""
      };

      if (!document.getElementById("admin-menu-details-card")) {
        container.innerHTML = `
          <div class="card" id="admin-menu-details-card">
            <div class="card-header" id="admin-menu-details-header"></div>
            <div class="filter-bar" id="admin-menu-filter-bar"></div>
            <div id="admin-menu-table-wrap"></div>
          </div>
        `;
      }

      this.renderAdminMenuSection();
    } catch (err) {
      container.innerHTML = `<div style="color:var(--danger); padding:20px;">Failed to load menu catalog: ${this.escapeHtml(err.message)}</div>`;
    }
  },

  selectAdminDisease(diseaseId) {
    if (!this._adminState) return;
    this._adminState.selectedDiseaseId = diseaseId || "";
    this.renderAdminMenuSection();
  },

  renderAdminMenuSection() {
    const header = document.getElementById("admin-menu-details-header");
    const filterBar = document.getElementById("admin-menu-filter-bar");
    if (!header || !filterBar || !this._adminState) return;

    const isAdmin = this.isAdmin();
    const selectedDisease = this._adminState.diseases.find((d) => d.id === this._adminState.selectedDiseaseId) || null;

    header.innerHTML = `
      <div>
        <span class="card-title">
          ${selectedDisease
            ? `Menu Catalog &amp; Price Details — ${this.escapeHtml(selectedDisease.name)}`
            : `Menu Catalog &amp; Price Details (${this._adminState.items.length} Items)`}
        </span>
        <div style="font-size:12px; color:var(--text-muted); margin-top:2px;">
          ${selectedDisease
            ? `${selectedDisease.avoid_ingredients ? `Avoid: ${this.escapeHtml(selectedDisease.avoid_ingredients)} · ` : ""}${isAdmin ? "Manage dish prices, stock, and suitability" : "Dish prices, stock, and suitability"} for ${this.escapeHtml(selectedDisease.name)}.`
            : (isAdmin
              ? "Manage dish prices, categories, kitchen stations, GST rates, stock availability, and disease rules."
              : "Browse dish prices, categories, stock availability, and dietary disease suitability.")}
        </div>
      </div>
      ${isAdmin ? `
        <div class="admin-actions-row">
          <button type="button" class="btn btn-outline btn-sm" onclick="App.showGstSettingsModal()">GST Rate Settings</button>
          <button type="button" class="btn btn-primary btn-sm" onclick="App.showDiseaseModal()">+ Add New Disease</button>
          <button type="button" class="btn btn-outline btn-sm" onclick="App.showCategoryModal()">+ Add Category</button>
          <button type="button" class="btn btn-accent btn-sm" onclick="App.showMenuItemModal()">+ Add Menu Item</button>
        </div>
      ` : ""}
    `;

    filterBar.innerHTML = `
      <input
        type="text"
        id="admin-menu-search"
        class="form-control"
        style="max-width:240px;"
        placeholder="Search dish name or code..."
        value="${this.escapeHtml(this._adminState.menuSearch)}"
      />
      <select id="admin-menu-category-filter" class="form-control" style="max-width:190px;">
        <option value="">All Categories (${this._adminState.categories.length})</option>
        ${this._adminState.categories.map((c) => `
          <option value="${this.escapeHtml(c.id)}" ${this._adminState.menuCategoryFilter === c.id ? "selected" : ""}>
            ${this.escapeHtml(c.name)}
          </option>
        `).join("")}
      </select>
      <select id="admin-menu-disease-filter" class="form-control" style="max-width:230px;">
        <option value="">Available Diseases (${this._adminState.diseases.length}) — All</option>
        ${this._adminState.diseases.map((d) => `
          <option value="${this.escapeHtml(d.id)}" ${this._adminState.selectedDiseaseId === d.id ? "selected" : ""}>
            ${this.escapeHtml(d.name)} (${(d.menu_rules || []).length})
          </option>
        `).join("")}
      </select>
      ${selectedDisease ? `
        <select id="admin-menu-rule-filter" class="form-control" style="max-width:185px;">
          <option value="all" ${this._adminState.diseaseRuleFilter === "all" ? "selected" : ""}>All Menu Dishes</option>
          <option value="mapped" ${this._adminState.diseaseRuleFilter === "mapped" ? "selected" : ""}>Mapped Only</option>
          <option value="recommended" ${this._adminState.diseaseRuleFilter === "recommended" ? "selected" : ""}>Recommended Only</option>
          <option value="restricted" ${this._adminState.diseaseRuleFilter === "restricted" ? "selected" : ""}>Restricted Only</option>
        </select>
        ${isAdmin ? `
          <div style="display:flex; gap:6px; margin-left:auto;">
            <button type="button" class="btn btn-outline btn-sm" onclick="App.showDiseaseModal('${selectedDisease.id}')">Edit Disease</button>
            <button type="button" class="btn btn-danger-outline btn-sm" onclick="App.deleteDisease('${selectedDisease.id}', '${this.escapeHtml(selectedDisease.name).replace(/'/g, "\\'")}')">Delete Disease</button>
          </div>
        ` : ""}
      ` : ""}
    `;

    document.getElementById("admin-menu-search").addEventListener("input", (e) => {
      this._adminState.menuSearch = e.target.value;
      this.renderAdminMenuTable();
    });
    document.getElementById("admin-menu-category-filter").addEventListener("change", (e) => {
      this._adminState.menuCategoryFilter = e.target.value;
      this.renderAdminMenuTable();
    });
    document.getElementById("admin-menu-disease-filter").addEventListener("change", (e) => {
      this.selectAdminDisease(e.target.value);
    });
    const ruleFilterEl = document.getElementById("admin-menu-rule-filter");
    if (ruleFilterEl) {
      ruleFilterEl.addEventListener("change", (e) => {
        this._adminState.diseaseRuleFilter = e.target.value;
        this.renderAdminMenuTable();
      });
    }

    this.renderAdminMenuTable();
  },

  renderAdminMenuTable() {
    const wrap = document.getElementById("admin-menu-table-wrap");
    if (!wrap || !this._adminState) return;

    const q = this._adminState.menuSearch.trim().toLowerCase();
    const catFilter = this._adminState.menuCategoryFilter;
    const selectedDisease = this._adminState.diseases.find((d) => d.id === this._adminState.selectedDiseaseId) || null;
    const ruleByItemId = {};
    if (selectedDisease) {
      (selectedDisease.menu_rules || []).forEach((r) => {
        ruleByItemId[r.menu_item_id] = r.rule_type;
      });
    }
    const ruleFilter = this._adminState.diseaseRuleFilter || "mapped";

    const filtered = this._adminState.items.filter((i) => {
      if (catFilter && i.category_id !== catFilter) return false;
      if (selectedDisease) {
        const currentRule = ruleByItemId[i.id] || "neutral";
        if (ruleFilter === "mapped" && currentRule === "neutral") return false;
        if (ruleFilter === "recommended" && currentRule !== "recommended") return false;
        if (ruleFilter === "restricted" && currentRule !== "restricted") return false;
      }
      if (!q) return true;
      return `${i.name} ${i.code} ${i.category_name || ""} ${i.description || ""}`.toLowerCase().includes(q);
    });

    if (filtered.length === 0) {
      wrap.innerHTML = `
        <div style="padding:36px 20px; text-align:center; color:var(--text-muted);">
          <p style="font-size:13px; margin-bottom:10px;">
            ${selectedDisease && ruleFilter === "mapped"
              ? `No dishes are mapped to "${this.escapeHtml(selectedDisease.name)}" yet.`
              : "No menu dishes match your filter."}
          </p>
          ${selectedDisease && ruleFilter === "mapped" ? `
            <button type="button" class="btn btn-primary btn-sm" onclick="App.showDiseaseMenuRulesModal('${selectedDisease.id}')">Map Dishes for ${this.escapeHtml(selectedDisease.name)}</button>
          ` : ""}
        </div>
      `;
      return;
    }

    const isAdmin = this.isAdmin();
    const userRole = String(this.currentUser?.role || "").toLowerCase();
    const canToggleStock = isAdmin || userRole === "chef";

    wrap.innerHTML = `
      <div class="table-responsive">
        <table class="data-table">
          <thead>
            <tr>
              <th>Code</th>
              <th>Dish &amp; Details</th>
              <th>Category</th>
              <th>Station</th>
              <th>Type</th>
              <th>Price</th>
              <th>GST</th>
              <th>Stock</th>
              ${isAdmin ? `<th>Actions</th>` : ""}
            </tr>
          </thead>
          <tbody>
            ${filtered.map((i) => {
              return `
                <tr>
                  <td><b>${this.escapeHtml(i.code)}</b></td>
                  <td>
                    <div style="font-weight:600; color:var(--primary);">${this.escapeHtml(i.name)}</div>
                    ${i.description ? `<div style="font-size:11px; color:var(--text-muted); margin-top:2px;">${this.escapeHtml(i.description)}</div>` : ""}
                  </td>
                  <td>${this.escapeHtml(i.category_name || "-")}</td>
                  <td><span class="badge badge-info">${this.escapeHtml(i.kitchen_station_name || "-")}</span></td>
                  <td><span class="badge ${i.is_veg ? 'badge-success' : 'badge-danger'}">${i.is_veg ? 'VEG' : 'NON-VEG'}</span></td>
                  <td><b>${this.formatPaise(i.base_price_paise)}</b></td>
                  <td>${i.tax_rate_percent}%</td>
                  <td>
                    ${canToggleStock ? `
                      <button type="button" class="btn ${i.is_available ? 'btn-outline' : 'btn-primary'} btn-sm" onclick="App.toggleItem('${i.id}', ${!i.is_available})">
                        ${i.is_available ? 'Available' : 'Not Available'}
                      </button>
                    ` : `
                      <span class="badge ${i.is_available ? 'badge-success' : 'badge-neutral'}">${i.is_available ? 'Available' : 'Not Available'}</span>
                    `}
                  </td>
                  ${isAdmin ? `
                    <td>
                      <div style="display:flex; gap:6px;">
                        <button type="button" class="btn btn-outline btn-sm" onclick="App.showMenuItemModal('${i.id}')">Edit</button>
                        <button type="button" class="btn btn-danger-outline btn-sm" onclick="App.deleteMenuItem('${i.id}', '${this.escapeHtml(i.name).replace(/'/g, "\\'")}')">Delete</button>
                      </div>
                    </td>
                  ` : ""}
                </tr>
              `;
            }).join("")}
          </tbody>
        </table>
      </div>
    `;
  },

  async quickSetDiseaseRule(diseaseId, menuItemId, newRuleType) {
    if (!this._adminState) return;
    const disease = this._adminState.diseases.find((d) => d.id === diseaseId);
    if (!disease) return;

    const rules = (disease.menu_rules || [])
      .filter((r) => r.menu_item_id !== menuItemId)
      .map((r) => ({ menu_item_id: r.menu_item_id, rule_type: r.rule_type, notes: r.notes || null }));

    if (newRuleType === "recommended" || newRuleType === "restricted") {
      rules.push({ menu_item_id: menuItemId, rule_type: newRuleType });
    }

    try {
      await ApiClient.updateDiseaseMenuRules(diseaseId, rules);
      this.showToast("Updated menu rule", "success");
      this.renderMenuCatalogWorkspace({ silent: true });
    } catch (err) {
      this.showToast(err.message || "Failed to update menu rule", "danger");
    }
  },

  showDiseaseModal(diseaseId = null) {
    const modal = document.getElementById("main-modal");
    const container = document.getElementById("modal-container");
    const existing = diseaseId && this._adminState
      ? this._adminState.diseases.find((d) => d.id === diseaseId)
      : null;

    modal.style.display = "flex";
    container.innerHTML = `
      <div class="modal-header">
        <b>${existing ? `Edit Disease: ${this.escapeHtml(existing.name)}` : "Add New Disease / Dietary Profile"}</b>
        <button type="button" style="border:none; background:none; font-size:20px; cursor:pointer;" onclick="App.closeModal()">✕</button>
      </div>
      <form id="disease-form">
        <div class="modal-body">
          <div class="auth-grid-2">
            <div class="form-group">
              <label class="form-label" for="dis-name">Disease / Condition Name</label>
              <input type="text" id="dis-name" class="form-control" required placeholder="e.g. Celiac / Gluten Allergy" value="${existing ? this.escapeHtml(existing.name) : ""}" />
            </div>
            <div class="form-group">
              <label class="form-label" for="dis-severity">Severity Level</label>
              <select id="dis-severity" class="form-control">
                ${["mild", "moderate", "high", "critical"].map((lvl) => `
                  <option value="${lvl}" ${(existing?.severity_level || "moderate") === lvl ? "selected" : ""}>
                    ${lvl.charAt(0).toUpperCase() + lvl.slice(1)}
                  </option>
                `).join("")}
              </select>
            </div>
          </div>

          <div class="form-group">
            <label class="form-label" for="dis-avoid">Ingredients / Nutrients to Avoid (comma-separated)</label>
            <input type="text" id="dis-avoid" class="form-control" placeholder="e.g. Wheat, Maida, Barley, Soy Sauce" value="${existing ? this.escapeHtml(existing.avoid_ingredients || "") : ""}" />
          </div>

          <div class="form-group">
            <label class="form-label" for="dis-desc">Clinical / Kitchen Description</label>
            <textarea id="dis-desc" class="form-control" rows="2" placeholder="Explain dietary impact or allergen risks">${existing ? this.escapeHtml(existing.description || "") : ""}</textarea>
          </div>

          <div class="form-group">
            <label class="form-label" for="dis-rec">Recommended Preparation Notes</label>
            <textarea id="dis-rec" class="form-control" rows="2" placeholder="e.g. Use gluten-free flour or grilled protein options">${existing ? this.escapeHtml(existing.recommended_notes || "") : ""}</textarea>
          </div>

          <label class="checkbox-inline" style="margin-bottom:${!existing && this._adminState?.items?.length ? '14px' : '0'};">
            <input type="checkbox" id="dis-active" ${!existing || existing.is_active ? "checked" : ""} />
            <span>Active disease profile</span>
          </label>

          ${!existing && this._adminState?.items?.length ? `
            <div class="form-group" style="margin-top:12px; margin-bottom:0;">
              <label class="form-label">Map Menu Dishes &amp; Prices (Optional)</label>
              <div class="rule-map-list" style="max-height:200px;">
                ${this._adminState.items.map((item) => `
                  <div class="rule-map-row">
                    <div>
                      <div class="rule-map-item-title">${this.escapeHtml(item.name)} <span style="color:var(--text-muted); font-weight:500;">(${this.escapeHtml(item.code)})</span></div>
                      <div class="rule-map-item-sub">${this.escapeHtml(item.category_name || "-")} · ${this.formatPaise(item.base_price_paise)} · ${item.is_veg ? "VEG" : "NON-VEG"}</div>
                    </div>
                    <select class="form-control new-dis-rule-select" data-item-id="${this.escapeHtml(item.id)}" style="padding:6px 10px; font-size:12px;">
                      <option value="neutral">Neutral</option>
                      <option value="recommended">✓ Recommended</option>
                      <option value="restricted">✕ Restricted</option>
                    </select>
                  </div>
                `).join("")}
              </div>
            </div>
          ` : ""}
        </div>
        <div class="modal-footer">
          <button type="button" class="btn btn-outline" onclick="App.closeModal()">Cancel</button>
          <button type="submit" class="btn btn-primary">${existing ? "Save Changes" : "Add Disease"}</button>
        </div>
      </form>
    `;

    document.getElementById("disease-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const payload = {
        name: document.getElementById("dis-name").value.trim(),
        severity_level: document.getElementById("dis-severity").value,
        avoid_ingredients: document.getElementById("dis-avoid").value.trim() || null,
        description: document.getElementById("dis-desc").value.trim() || null,
        recommended_notes: document.getElementById("dis-rec").value.trim() || null,
        is_active: document.getElementById("dis-active").checked
      };

      if (!existing) {
        const menuRules = [];
        document.querySelectorAll(".new-dis-rule-select").forEach((sel) => {
          if (sel.value === "recommended" || sel.value === "restricted") {
            menuRules.push({ menu_item_id: sel.dataset.itemId, rule_type: sel.value });
          }
        });
        payload.menu_rules = menuRules;
      }

      try {
        if (existing) {
          await ApiClient.updateDisease(existing.id, payload);
          this.showToast(`Updated disease '${payload.name}'`, "success");
        } else {
          const created = await ApiClient.createDisease(payload);
          if (this._adminState) {
            this._adminState.selectedDiseaseId = created.id;
          }
          this.showToast(`Added disease '${payload.name}'`, "success");
        }
        this.closeModal();
        this.renderMenuCatalogWorkspace({ silent: true });
      } catch (err) {
        this.showToast(err.message || "Failed to save disease", "danger");
      }
    });
  },

  showDiseaseMenuRulesModal(diseaseId) {
    if (!this._adminState) return;
    const disease = this._adminState.diseases.find((d) => d.id === diseaseId);
    if (!disease) return;

    const existingMap = {};
    (disease.menu_rules || []).forEach((r) => {
      existingMap[r.menu_item_id] = r.rule_type;
    });

    const modal = document.getElementById("main-modal");
    const container = document.getElementById("modal-container");
    modal.style.display = "flex";

    container.innerHTML = `
      <div class="modal-header">
        <b>Map Menu Dishes for ${this.escapeHtml(disease.name)}</b>
        <button type="button" style="border:none; background:none; font-size:20px; cursor:pointer;" onclick="App.closeModal()">✕</button>
      </div>
      <form id="disease-rules-form">
        <div class="modal-body">
          <div class="form-group" style="margin-bottom:12px;">
            <input type="text" id="rule-map-search" class="form-control" placeholder="Filter menu dishes..." />
          </div>
          <div class="rule-map-list" id="rule-map-list">
            ${this._adminState.items.map((item) => {
              const current = existingMap[item.id] || "neutral";
              return `
                <div class="rule-map-row" data-search="${this.escapeHtml(`${item.name} ${item.code} ${item.category_name || ""}`).toLowerCase()}">
                  <div>
                    <div class="rule-map-item-title">${this.escapeHtml(item.name)} <span style="color:var(--text-muted); font-weight:500;">(${this.escapeHtml(item.code)})</span></div>
                    <div class="rule-map-item-sub">${this.escapeHtml(item.category_name || "-")} · ${this.formatPaise(item.base_price_paise)}</div>
                  </div>
                  <select class="form-control rule-type-select" data-item-id="${this.escapeHtml(item.id)}" style="padding:6px 10px; font-size:12px;">
                    <option value="neutral" ${current === "neutral" ? "selected" : ""}>Neutral (Standard)</option>
                    <option value="recommended" ${current === "recommended" ? "selected" : ""}>✓ Recommended</option>
                    <option value="restricted" ${current === "restricted" ? "selected" : ""}>✕ Restricted / Avoid</option>
                  </select>
                </div>
              `;
            }).join("")}
          </div>
        </div>
        <div class="modal-footer">
          <button type="button" class="btn btn-outline" onclick="App.closeModal()">Cancel</button>
          <button type="submit" class="btn btn-primary">Save Menu Rules</button>
        </div>
      </form>
    `;

    document.getElementById("rule-map-search").addEventListener("input", (e) => {
      const q = e.target.value.trim().toLowerCase();
      document.querySelectorAll("#rule-map-list .rule-map-row").forEach((row) => {
        const match = !q || (row.dataset.search || "").includes(q);
        row.style.display = match ? "grid" : "none";
      });
    });

    document.getElementById("disease-rules-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const rules = [];
      document.querySelectorAll("#rule-map-list .rule-type-select").forEach((sel) => {
        if (sel.value === "recommended" || sel.value === "restricted") {
          rules.push({
            menu_item_id: sel.dataset.itemId,
            rule_type: sel.value
          });
        }
      });

      try {
        await ApiClient.updateDiseaseMenuRules(disease.id, rules);
        this.closeModal();
        this.showToast(`Updated menu rules for '${disease.name}'`, "success");
        this._adminState.selectedDiseaseId = disease.id;
        this.renderMenuCatalogWorkspace({ silent: true });
      } catch (err) {
        this.showToast(err.message || "Failed to save menu rules", "danger");
      }
    });
  },

  async deleteDisease(diseaseId, diseaseName) {
    if (!confirm(`Delete disease profile "${diseaseName}" and its menu mappings?`)) return;
    try {
      await ApiClient.deleteDisease(diseaseId);
      this.showToast(`Deleted '${diseaseName}'`, "success");
      this.renderMenuCatalogWorkspace({ silent: true });
    } catch (err) {
      this.showToast(err.message || "Failed to delete disease", "danger");
    }
  },

  showMenuItemModal(itemId = null) {
    if (!this._adminState) return;
    const { categories, stations, items } = this._adminState;
    if (categories.length === 0 || stations.length === 0) {
      this.showToast("Please ensure at least one food category and kitchen station exist first.", "warning");
      return;
    }

    const existing = itemId ? items.find((i) => i.id === itemId) : null;
    const modal = document.getElementById("main-modal");
    const container = document.getElementById("modal-container");
    modal.style.display = "flex";

    container.innerHTML = `
      <div class="modal-header">
        <b>${existing ? `Edit Dish: ${this.escapeHtml(existing.name)}` : "Add New Menu Item"}</b>
        <button type="button" style="border:none; background:none; font-size:20px; cursor:pointer;" onclick="App.closeModal()">✕</button>
      </div>
      <form id="menu-item-form">
        <div class="modal-body">
          <div class="auth-grid-2">
            <div class="form-group">
              <label class="form-label" for="mi-name">Dish Name</label>
              <input type="text" id="mi-name" class="form-control" required placeholder="e.g. Grilled Tofu Salad" value="${existing ? this.escapeHtml(existing.name) : ""}" />
            </div>
            <div class="form-group">
              <label class="form-label" for="mi-code">Item Code</label>
              <input type="text" id="mi-code" class="form-control" required placeholder="e.g. SAL-01" value="${existing ? this.escapeHtml(existing.code) : ""}" />
            </div>
          </div>

          <div class="auth-grid-2">
            <div class="form-group">
              <label class="form-label" for="mi-category">Food Category</label>
              <select id="mi-category" class="form-control" required>
                ${categories.map((c) => `
                  <option value="${this.escapeHtml(c.id)}" ${existing?.category_id === c.id ? "selected" : ""}>
                    ${this.escapeHtml(c.name)}
                  </option>
                `).join("")}
              </select>
            </div>
            <div class="form-group">
              <label class="form-label" for="mi-station">Kitchen Station</label>
              <select id="mi-station" class="form-control" required>
                ${stations.map((s) => `
                  <option value="${this.escapeHtml(s.id)}" ${existing?.kitchen_station_id === s.id ? "selected" : ""}>
                    ${this.escapeHtml(s.name)}
                  </option>
                `).join("")}
              </select>
            </div>
          </div>

          <div class="auth-grid-2">
            <div class="form-group">
              <label class="form-label" for="mi-price">Price (₹)</label>
              <input type="number" id="mi-price" class="form-control" required min="0" step="0.01" value="${existing ? (existing.base_price_paise / 100).toFixed(2) : "250.00"}" />
            </div>
            <div class="form-group">
              <label class="form-label" for="mi-gst">GST Rate (%)</label>
              <input type="number" id="mi-gst" class="form-control" required min="0" max="28" step="0.5" value="${existing ? existing.tax_rate_percent : "5"}" />
            </div>
          </div>

          <div class="form-group">
            <label class="form-label" for="mi-desc">Description &amp; Ingredients</label>
            <textarea id="mi-desc" class="form-control" rows="2" placeholder="Optional dish description or key ingredients">${existing ? this.escapeHtml(existing.description || "") : ""}</textarea>
          </div>

          <div style="display:flex; gap:20px; flex-wrap:wrap;">
            <label class="checkbox-inline">
              <input type="checkbox" id="mi-veg" ${!existing || existing.is_veg ? "checked" : ""} />
              <span>Vegetarian Dish</span>
            </label>
            <label class="checkbox-inline">
              <input type="checkbox" id="mi-available" ${!existing || existing.is_available ? "checked" : ""} />
              <span>Available (In Stock)</span>
            </label>
          </div>
        </div>
        <div class="modal-footer">
          <button type="button" class="btn btn-outline" onclick="App.closeModal()">Cancel</button>
          <button type="submit" class="btn btn-primary">${existing ? "Save Menu Item" : "Create Menu Item"}</button>
        </div>
      </form>
    `;

    document.getElementById("menu-item-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const priceRupees = parseFloat(document.getElementById("mi-price").value || "0");
      const gstPercent = parseFloat(document.getElementById("mi-gst").value || "5");
      const payload = {
        name: document.getElementById("mi-name").value.trim(),
        code: document.getElementById("mi-code").value.trim().toUpperCase(),
        category_id: document.getElementById("mi-category").value,
        kitchen_station_id: document.getElementById("mi-station").value,
        base_price_paise: Math.max(0, Math.round(priceRupees * 100)),
        tax_rate_percent: Math.max(0, gstPercent),
        description: document.getElementById("mi-desc").value.trim() || null,
        is_veg: document.getElementById("mi-veg").checked,
        is_available: document.getElementById("mi-available").checked
      };

      try {
        if (existing) {
          await ApiClient.updateMenuItem(existing.id, payload);
          this.showToast(`Updated '${payload.name}'`, "success");
        } else {
          await ApiClient.createMenuItem(payload);
          this.showToast(`Added '${payload.name}' to menu`, "success");
        }
        this.closeModal();
        this.renderMenuCatalogWorkspace({ silent: true });
      } catch (err) {
        this.showToast(err.message || "Failed to save menu item", "danger");
      }
    });
  },

  async deleteMenuItem(itemId, itemName) {
    if (!confirm(`Delete menu item "${itemName}"?`)) return;
    try {
      await ApiClient.deleteMenuItem(itemId);
      this.showToast(`Deleted '${itemName}'`, "success");
      this.renderMenuCatalogWorkspace({ silent: true });
    } catch (err) {
      this.showToast(err.message || "Failed to delete menu item", "danger");
    }
  },

  showCategoryModal() {
    const modal = document.getElementById("main-modal");
    const container = document.getElementById("modal-container");
    modal.style.display = "flex";
    const nextOrder = (this._adminState?.categories?.length || 0) + 1;

    container.innerHTML = `
      <div class="modal-header">
        <b>Add Food Category</b>
        <button type="button" style="border:none; background:none; font-size:20px; cursor:pointer;" onclick="App.closeModal()">✕</button>
      </div>
      <form id="category-form">
        <div class="modal-body">
          <div class="form-group">
            <label class="form-label" for="cat-name">Category Name</label>
            <input type="text" id="cat-name" class="form-control" required placeholder="e.g. Healthy &amp; Diet Specials" />
          </div>
          <div class="form-group">
            <label class="form-label" for="cat-order">Display Order</label>
            <input type="number" id="cat-order" class="form-control" min="0" value="${nextOrder}" />
          </div>
        </div>
        <div class="modal-footer">
          <button type="button" class="btn btn-outline" onclick="App.closeModal()">Cancel</button>
          <button type="submit" class="btn btn-primary">Create Category</button>
        </div>
      </form>
    `;

    document.getElementById("category-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const payload = {
        name: document.getElementById("cat-name").value.trim(),
        display_order: parseInt(document.getElementById("cat-order").value || "0", 10),
        is_active: true
      };
      try {
        await ApiClient.createMenuCategory(payload);
        this.closeModal();
        this.showToast(`Created category '${payload.name}'`, "success");
        this.renderMenuCatalogWorkspace({ silent: true });
      } catch (err) {
        this.showToast(err.message || "Failed to create category", "danger");
      }
    });
  },

  // 6. BILLING & FOLIO MANAGEMENT MODULE
  renderActiveRoomFoliosTableHtml(bookings) {
    return `
      <div class="table-responsive">
        <table class="data-table">
          <thead>
            <tr>
              <th>Booking #</th>
              <th>Room</th>
              <th>Guest Name</th>
              <th>Check-in Date</th>
              <th>Advance Paid</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            ${bookings.length === 0 ? `
              <tr><td colspan="6" style="text-align:center; color:var(--text-muted); padding:20px;">No active room folios pending settlement.</td></tr>
            ` : bookings.map(b => `
              <tr>
                <td><b>${this.escapeHtml(b.booking_code)}</b></td>
                <td><b>Room ${this.escapeHtml(b.room.room_number)}</b></td>
                <td>${this.escapeHtml(b.customer.name)} (${this.escapeHtml(b.customer.phone)})</td>
                <td>${new Date(b.check_in_time).toLocaleDateString()}</td>
                <td><span style="color:var(--success); font-weight:600;">${this.formatPaise(b.advance_paid_paise)}</span></td>
                <td>
                  <button class="btn btn-primary btn-sm" onclick="App.showFolioModal({ room_booking_id: '${this.escapeHtml(b.id)}' })">View Folio &amp; Checkout</button>
                </td>
              </tr>
            `).join("")}
          </tbody>
        </table>
      </div>
    `;
  },

  renderSavedInvoicesCardHtml({ title, invoices, invoiceFilters = {}, showTypeFilter = true, targetModule = "billing" }) {
    const hasActiveFilters = Boolean(invoiceFilters.search || (showTypeFilter && invoiceFilters.bill_type) || invoiceFilters.payment_status);
    return `
      <div class="card">
        <div class="card-header" style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:12px;">
          <span class="card-title" id="stored-invoices-title">${title} (${invoices.length})</span>
          <div style="display:flex; gap:8px; flex-wrap:wrap; align-items:center;">
            <input
              type="text"
              id="billing-invoice-search"
              class="form-control"
              style="width:210px; padding:7px 12px; font-size:13px; line-height:1.4;"
              placeholder="Search Invoice #, Guest, Phone"
              value="${this.escapeHtml(invoiceFilters.search || "")}"
              onkeydown="if (event.key === 'Enter') App.applyInvoiceFilters('${targetModule}')"
            />
            ${showTypeFilter ? `
              <select id="billing-invoice-type" class="form-control" style="width:175px; padding:7px 12px; font-size:13px; line-height:1.4;" onchange="App.applyInvoiceFilters('${targetModule}')">
                <option value="" ${!invoiceFilters.bill_type ? "selected" : ""}>All Bills (Food &amp; Room)</option>
                <option value="restaurant" ${invoiceFilters.bill_type === "restaurant" ? "selected" : ""}>Food / Restaurant</option>
                <option value="hotel_folio" ${invoiceFilters.bill_type === "hotel_folio" ? "selected" : ""}>Room / Hotel Folio</option>
              </select>
            ` : ""}
            <select id="billing-invoice-status" class="form-control" style="width:145px; padding:7px 12px; font-size:13px; line-height:1.4;" onchange="App.applyInvoiceFilters('${targetModule}')">
              <option value="" ${!invoiceFilters.payment_status ? "selected" : ""}>All Statuses</option>
              <option value="paid" ${invoiceFilters.payment_status === "paid" ? "selected" : ""}>Paid</option>
              <option value="partial" ${invoiceFilters.payment_status === "partial" ? "selected" : ""}>Partial</option>
              <option value="pending" ${invoiceFilters.payment_status === "pending" ? "selected" : ""}>Pending</option>
            </select>
            <button type="button" class="btn btn-primary btn-sm" onclick="App.applyInvoiceFilters('${targetModule}')">Search</button>
            ${hasActiveFilters ? `
              <button type="button" class="btn btn-outline btn-sm" onclick="App.resetInvoiceFilters('${targetModule}')">Reset</button>
            ` : ""}
          </div>
        </div>
        <div style="padding:20px;">
          <div class="table-responsive">
            <table class="data-table">
              <thead>
                <tr>
                  <th>Invoice #</th>
                  <th>Date &amp; Time</th>
                  <th>Type / Source</th>
                  <th>Guest</th>
                  <th>Total</th>
                  <th>Paid / Balance</th>
                  <th>Status</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody id="stored-invoices-tbody">
                ${this.renderSavedInvoicesRowsHtml(invoices)}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    `;
  },

  async renderRoomBillsView() {
    const container = document.getElementById("view-content");
    container.innerHTML = `<div style="text-align:center; padding:40px;">Loading room folios &amp; room bills...</div>`;

    try {
      const roomBillFilters = this._roomBillFilters || {};
      const [bookings, storedRoomInvoices] = await Promise.all([
        ApiClient.getActiveBookings(),
        typeof ApiClient.getInvoices === "function"
          ? ApiClient.getInvoices({ ...roomBillFilters, bill_type: "hotel_folio" })
          : Promise.resolve([])
      ]);
      const roomInvoices = Array.isArray(storedRoomInvoices) ? storedRoomInvoices : [];

      container.innerHTML = `
        <div class="card">
          <div class="card-header">
            <span class="card-title">Active Hotel Room Folios Pending Checkout (${bookings.length})</span>
          </div>
          <div style="padding:20px;">
            ${this.renderActiveRoomFoliosTableHtml(bookings)}
          </div>
        </div>

        ${this.renderSavedInvoicesCardHtml({
          title: "Saved Room Bills &amp; Invoices History",
          invoices: roomInvoices,
          invoiceFilters: roomBillFilters,
          showTypeFilter: false,
          targetModule: "room-bills"
        })}
      `;
    } catch (err) {
      container.innerHTML = `<div style="color:var(--danger);">Error: ${this.escapeHtml(err.message)}</div>`;
    }
  },

  async renderBillingView() {
    const container = document.getElementById("view-content");
    container.innerHTML = `<div style="text-align:center; padding:40px;">Loading billing overview...</div>`;

    try {
      const isCashierOnly = this.isCashier();
      const invoiceFilters = this._invoiceFilters || {};
      const effectiveQuery = isCashierOnly
        ? { ...invoiceFilters, bill_type: "restaurant" }
        : invoiceFilters;
      const [bookings, billRequests, orders, storedInvoices] = await Promise.all([
        isCashierOnly ? Promise.resolve([]) : ApiClient.getActiveBookings(),
        typeof ApiClient.getBillRequests === "function" ? ApiClient.getBillRequests() : Promise.resolve([]),
        ApiClient.getOrders("served"),
        typeof ApiClient.getInvoices === "function" ? ApiClient.getInvoices(effectiveQuery) : Promise.resolve([])
      ]);
      const transferredBills = (Array.isArray(billRequests) ? billRequests : [])
        .filter((o) => !isCashierOnly || !o.room_booking_id);
      const servedOrders = (Array.isArray(orders) ? orders : [])
        .filter((o) => !o.bill_requested && (!isCashierOnly || !o.room_booking_id));
      const invoices = Array.isArray(storedInvoices) ? storedInvoices : [];
      this._pendingBillRequests = transferredBills;
      this.updateBillingBadgeCount(transferredBills.length);

      container.innerHTML = `
        <div class="card ${transferredBills.length > 0 ? "bill-transfer-card" : ""}">
          <div class="card-header">
            <span class="card-title">Transferred Bill Requests from Waiters (${transferredBills.length})</span>
            ${transferredBills.length > 0 ? `<span class="badge badge-warning">Action Required</span>` : ""}
          </div>
          <div style="padding:20px;">
            <div class="table-responsive">
              <table class="data-table">
                <thead>
                  <tr>
                    <th>Order #</th>
                    <th>Destination</th>
                    <th>Waiter</th>
                    <th>Requested At</th>
                    <th>Items</th>
                    <th>Status</th>
                    <th>Total</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  ${transferredBills.length === 0 ? `
                    <tr><td colspan="8" style="text-align:center; color:var(--text-muted); padding:20px;">No pending bill requests from waiters.</td></tr>
                  ` : transferredBills.map((o) => {
                    const dest = o.table_number
                      ? `Table ${this.escapeHtml(o.table_number)}`
                      : (o.room_number ? `Room ${this.escapeHtml(o.room_number)}` : "Takeaway");
                    const reqBy = o.bill_requested_by_name || o.waiter_name || "Waiter";
                    const reqTime = o.bill_requested_at ? new Date(o.bill_requested_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "Just now";
                    const settleTarget = o.room_booking_id
                      ? `{ room_booking_id: '${this.escapeHtml(o.room_booking_id)}' }`
                      : `{ order_id: '${this.escapeHtml(o.id)}' }`;
                    return `
                      <tr class="bill-transfer-row">
                        <td><b>${this.escapeHtml(o.order_number)}</b></td>
                        <td>
                          <b>${dest}</b>
                          <span class="badge badge-warning" style="margin-left:6px;">Waiting Bill</span>
                        </td>
                        <td>${this.escapeHtml(reqBy)}</td>
                        <td>${this.escapeHtml(reqTime)}</td>
                        <td>${(o.items || []).length} Dishes</td>
                        <td><span class="badge badge-info">${this.escapeHtml(o.status)}</span></td>
                        <td><b>${this.formatPaise(o.total_paise)}</b></td>
                        <td>
                          <button class="btn btn-accent btn-sm" onclick="App.showFolioModal(${settleTarget})">Settle &amp; Print Bill</button>
                        </td>
                      </tr>
                    `;
                  }).join("")}
                </tbody>
              </table>
            </div>
          </div>
        </div>

        <div class="card">
          <div class="card-header">
            <span class="card-title">${isCashierOnly ? "Active Food Bills to Settle" : "Active Guest Folios &amp; Bills to Settle"}</span>
          </div>
          <div style="padding:20px;">
            ${!isCashierOnly ? `
              <h4 style="font-size:14px; margin-bottom:12px; color:var(--primary);">Active Hotel Room Folios (${bookings.length})</h4>
              <div style="margin-bottom:24px;">
                ${this.renderActiveRoomFoliosTableHtml(bookings)}
              </div>
            ` : ""}

            <h4 style="font-size:14px; margin-bottom:12px; color:var(--primary);">${isCashierOnly ? `Served Food &amp; Dine-in Orders (${servedOrders.length})` : `Other Served Dine-in Orders (${servedOrders.length})`}</h4>
            <div class="table-responsive">
              <table class="data-table">
                <thead>
                  <tr>
                    <th>Order #</th>
                    <th>Destination</th>
                    <th>Items</th>
                    <th>Total</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  ${servedOrders.length === 0 ? `
                    <tr><td colspan="5" style="text-align:center; color:var(--text-muted); padding:20px;">No other served dine-in orders waiting for settlement.</td></tr>
                  ` : servedOrders.map(o => `
                    <tr>
                      <td><b>${this.escapeHtml(o.order_number)}</b></td>
                      <td>Table ${this.escapeHtml(o.table_number || "Takeaway")}</td>
                      <td>${o.items.length} Dishes</td>
                      <td><b>${this.formatPaise(o.total_paise)}</b></td>
                      <td>
                        <button class="btn btn-accent btn-sm" onclick="App.showFolioModal({ order_id: '${this.escapeHtml(o.id)}' })">Settle Bill</button>
                      </td>
                    </tr>
                  `).join("")}
                </tbody>
              </table>
            </div>
          </div>
        </div>

        ${this.renderSavedInvoicesCardHtml({
          title: isCashierOnly ? "Saved Food Bills &amp; Invoices History" : "Saved Bills &amp; Invoices History",
          invoices,
          invoiceFilters,
          showTypeFilter: !isCashierOnly,
          targetModule: "billing"
        })}
      `;
    } catch (err) {
      container.innerHTML = `<div style="color:var(--danger);">Error: ${this.escapeHtml(err.message)}</div>`;
    }
  },

  renderSavedInvoicesRowsHtml(invoices) {
    if (!invoices || invoices.length === 0) {
      return `<tr><td colspan="8" style="text-align:center; color:var(--text-muted); padding:24px;">No stored bills match the current filter.</td></tr>`;
    }
    return invoices.map((inv) => {
      const isFolio = inv.bill_type === "hotel_folio" || Boolean(inv.room_booking_id);
      const sourceDetail = isFolio
        ? `Hotel Folio${inv.room_number ? ` · Room ${this.escapeHtml(inv.room_number)}` : ""}`
        : `Restaurant${inv.table_number ? ` · Table ${this.escapeHtml(inv.table_number)}` : (inv.order_number ? ` · ${this.escapeHtml(inv.order_number)}` : "")}`;
      const statusBadgeClass = inv.payment_status === "paid"
        ? "badge-success"
        : (inv.payment_status === "partial" ? "badge-warning" : "badge-danger");
      const createdLabel = inv.created_at ? new Date(inv.created_at).toLocaleString() : "-";
      return `
        <tr>
          <td><b>${this.escapeHtml(inv.invoice_number)}</b></td>
          <td>${this.escapeHtml(createdLabel)}</td>
          <td>${sourceDetail}</td>
          <td>${this.escapeHtml(inv.customer_name || "Guest")}${inv.customer_phone ? ` (${this.escapeHtml(inv.customer_phone)})` : ""}</td>
          <td><b>${this.formatPaise(inv.net_payable_paise)}</b></td>
          <td>
            <span style="color:var(--success); font-weight:600;">${this.formatPaise(inv.paid_amount_paise)}</span>
            ${inv.balance_amount_paise > 0 ? `<div style="font-size:11px; color:var(--danger);">Due: ${this.formatPaise(inv.balance_amount_paise)}</div>` : ""}
          </td>
          <td><span class="badge ${statusBadgeClass}">${this.escapeHtml(inv.payment_status)}</span></td>
          <td style="display:flex; gap:6px; flex-wrap:wrap;">
            <button type="button" class="btn btn-outline btn-sm" onclick="App.showSavedInvoiceModal('${this.escapeHtml(inv.id)}')">View Bill</button>
            <button type="button" class="btn btn-primary btn-sm" onclick="App.showInvoiceReceiptModal('${this.escapeHtml(inv.id)}')">Receipt</button>
            ${inv.balance_amount_paise > 0 ? `
              <button type="button" class="btn btn-accent btn-sm" onclick="App.openBalancePaymentModal('${this.escapeHtml(inv.id)}')">Collect Due</button>
            ` : ""}
          </td>
        </tr>
      `;
    }).join("");
  },

  async applyInvoiceFilters(targetModule = "billing") {
    const search = document.getElementById("billing-invoice-search")?.value?.trim() || "";
    const bill_type = document.getElementById("billing-invoice-type")?.value || "";
    const payment_status = document.getElementById("billing-invoice-status")?.value || "";
    if (targetModule === "room-bills") {
      this._roomBillFilters = { search, payment_status };
      await this.renderRoomBillsView();
    } else {
      this._invoiceFilters = { search, bill_type, payment_status };
      await this.renderBillingView();
    }
  },

  async resetInvoiceFilters(targetModule = "billing") {
    if (targetModule === "room-bills") {
      this._roomBillFilters = {};
      await this.renderRoomBillsView();
    } else {
      this._invoiceFilters = {};
      await this.renderBillingView();
    }
  },

  async showSavedInvoiceModal(invoiceId) {
    const modal = document.getElementById("main-modal");
    const container = document.getElementById("modal-container");
    modal.style.display = "flex";
    container.innerHTML = `<div style="padding:40px; text-align:center;">Loading saved bill...</div>`;

    try {
      const inv = await ApiClient.getInvoice(invoiceId);
      const isFolio = inv.bill_type === "hotel_folio" || Boolean(inv.room_booking_id);
      const sourceLabel = isFolio
        ? `Room ${this.escapeHtml(inv.room_number || "-")}${inv.booking_code ? ` (${this.escapeHtml(inv.booking_code)})` : ""}`
        : `${inv.table_number ? `Table ${this.escapeHtml(inv.table_number)}` : "Takeaway"}${inv.order_number ? ` (${this.escapeHtml(inv.order_number)})` : ""}`;
      const payments = Array.isArray(inv.payments) ? inv.payments : [];

      container.innerHTML = `
        <div class="modal-header">
          <div>
            <b style="font-size:18px;">Saved Bill: ${this.escapeHtml(inv.invoice_number)}</b>
            <div style="font-size:12px; color:var(--text-muted); margin-top:2px;">
              ${new Date(inv.created_at).toLocaleString()} · ${sourceLabel}
            </div>
          </div>
          <button type="button" style="border:none; background:none; font-size:20px; cursor:pointer;" onclick="App.closeModal()">✕</button>
        </div>
        <div class="modal-body">
          ${this.renderBillBreakdownHtml({
            ...inv,
            advance_paid_paise: inv.advance_adjusted_paise
          })}
          <div style="background:#F8FAFC; padding:12px 16px; border-radius:8px; font-size:13px; margin-bottom:16px; display:flex; justify-content:space-between; flex-wrap:wrap; gap:12px;">
            ${inv.discount_paise > 0 ? `<span>Discount${inv.discount_reason ? ` (${this.escapeHtml(inv.discount_reason)})` : ""}: <b>-${this.formatPaise(inv.discount_paise)}</b></span>` : ""}
            <span>Paid: <b style="color:var(--success);">${this.formatPaise(inv.paid_amount_paise)}</b></span>
            <span>Balance Due: <b style="color:${inv.balance_amount_paise > 0 ? "var(--danger)" : "var(--success)"};">${this.formatPaise(inv.balance_amount_paise)}</b></span>
            <span>Status: <b style="text-transform:uppercase;">${this.escapeHtml(inv.payment_status)}</b></span>
          </div>
          <h4 style="font-size:14px; margin-bottom:8px; color:var(--primary);">Recorded Payments (${payments.length})</h4>
          <div class="table-responsive">
            <table class="data-table">
              <thead>
                <tr>
                  <th>Time</th>
                  <th>Method</th>
                  <th>Type</th>
                  <th>Reference</th>
                  <th>Amount</th>
                </tr>
              </thead>
              <tbody>
                ${payments.length === 0 ? `
                  <tr><td colspan="5" style="text-align:center; color:var(--text-muted); padding:14px;">No payments recorded against this bill yet.</td></tr>
                ` : payments.map((p) => `
                  <tr>
                    <td>${new Date(p.payment_time).toLocaleString()}</td>
                    <td>${this.escapeHtml(this.formatPaymentChannelLabel(p.payment_method))}</td>
                    <td>${this.escapeHtml(p.payment_type)}</td>
                    <td>${this.escapeHtml(p.transaction_reference || "-")}</td>
                    <td><b>${this.formatPaise(p.amount_paise)}</b></td>
                  </tr>
                `).join("")}
              </tbody>
            </table>
          </div>
        </div>
        <div class="modal-footer">
          <button type="button" class="btn btn-outline" onclick="App.closeModal()">Close</button>
          ${inv.balance_amount_paise > 0 ? `
            <button type="button" class="btn btn-accent" onclick="App.openBalancePaymentModal('${this.escapeHtml(inv.id)}')">Collect Balance</button>
          ` : ""}
          <button type="button" class="btn btn-primary" onclick="App.showInvoiceReceiptModal('${this.escapeHtml(inv.id)}')">🖨️ Reprint Receipt</button>
        </div>
      `;
    } catch (err) {
      container.innerHTML = `<div style="padding:20px; color:var(--danger);">Error: ${this.escapeHtml(err.message)}</div>`;
    }
  },

  async showInvoiceReceiptModal(invoiceId) {
    const modal = document.getElementById("main-modal");
    const container = document.getElementById("modal-container");
    modal.style.display = "flex";
    container.innerHTML = `<div style="padding:40px; text-align:center;">Loading 80mm receipt...</div>`;

    try {
      const receipt = await ApiClient.getThermalReceiptText(invoiceId);
      container.innerHTML = `
        <div class="modal-header">
          <b>Thermal Receipt Preview (80mm)</b>
          <button type="button" style="border:none; background:none; font-size:20px; cursor:pointer;" onclick="App.closeModal()">✕</button>
        </div>
        <div class="modal-body" style="background:#F1F5F9; padding:20px; text-align:center;">
          <div class="receipt-paper">${this.escapeHtml(receipt.receipt_text)}</div>
        </div>
        <div class="modal-footer">
          <button type="button" class="btn btn-outline" onclick="App.closeModal()">Close</button>
          <button type="button" class="btn btn-primary" onclick="window.print()">🖨️ Direct Print</button>
        </div>
      `;
    } catch (err) {
      container.innerHTML = `<div style="padding:20px; color:var(--danger);">Error: ${this.escapeHtml(err.message)}</div>`;
    }
  },

  async openBalancePaymentModal(invoiceId) {
    const modal = document.getElementById("main-modal");
    const container = document.getElementById("modal-container");
    modal.style.display = "flex";
    container.innerHTML = `<div style="padding:40px; text-align:center;">Loading balance details...</div>`;

    try {
      const inv = await ApiClient.getInvoice(invoiceId);
      const duePaise = Math.max(0, Number(inv.balance_amount_paise || 0));
      container.innerHTML = `
        <div class="modal-header">
          <b>Collect Balance Payment: ${this.escapeHtml(inv.invoice_number)}</b>
          <button type="button" style="border:none; background:none; font-size:20px; cursor:pointer;" onclick="App.closeModal()">✕</button>
        </div>
        <form id="balance-payment-form">
          <div class="modal-body">
            <div style="margin-bottom:14px; font-size:13px; color:var(--text-muted);">
              Guest: <b style="color:var(--primary);">${this.escapeHtml(inv.customer_name || "Guest")}</b> · Outstanding Due: <b style="color:var(--danger);">${this.formatPaise(duePaise)}</b>
            </div>
            <div class="auth-grid-2">
              <div class="form-group">
                <label class="form-label" for="bal-pay-method">Payment Method</label>
                <select id="bal-pay-method" class="form-control" required>
                  <option value="cash">Cash</option>
                  <option value="upi">UPI</option>
                  <option value="card_credit">Credit Card</option>
                  <option value="card_debit">Debit Card</option>
                  <option value="bank_transfer">Bank Transfer</option>
                </select>
              </div>
              <div class="form-group">
                <label class="form-label" for="bal-pay-amount">Amount Collected (₹)</label>
                <input type="number" id="bal-pay-amount" class="form-control" min="0.01" max="${(duePaise / 100).toFixed(2)}" step="0.01" value="${(duePaise / 100).toFixed(2)}" required />
              </div>
            </div>
            <div class="form-group" style="margin-bottom:0;">
              <label class="form-label" for="bal-pay-ref">Transaction Reference (Optional)</label>
              <input type="text" id="bal-pay-ref" class="form-control" placeholder="e.g. UPI/TXN/12345" />
            </div>
          </div>
          <div class="modal-footer">
            <button type="button" class="btn btn-outline" onclick="App.showSavedInvoiceModal('${this.escapeHtml(inv.id)}')">Back</button>
            <button type="submit" id="bal-pay-submit" class="btn btn-accent">Record Payment</button>
          </div>
        </form>
      `;

      document.getElementById("balance-payment-form").addEventListener("submit", async (e) => {
        e.preventDefault();
        const btn = document.getElementById("bal-pay-submit");
        btn.disabled = true;
        btn.textContent = "Recording...";
        try {
          const amountPaise = Math.max(0, Math.round(parseFloat(document.getElementById("bal-pay-amount").value || "0") * 100));
          const method = document.getElementById("bal-pay-method").value;
          const ref = document.getElementById("bal-pay-ref").value.trim() || null;
          await ApiClient.recordPayment({
            invoice_id: inv.id,
            payment_type: amountPaise >= duePaise ? "settlement" : "partial",
            payment_method: method,
            amount_paise: amountPaise,
            transaction_reference: ref
          });
          this.showToast(`Payment recorded for ${inv.invoice_number}`, "success");
          await this.showInvoiceReceiptModal(inv.id);
          await this.navigate(this.activeModule);
        } catch (err) {
          this.showToast(`Failed: ${err.message}`, "danger");
          btn.disabled = false;
          btn.textContent = "Record Payment";
        }
      });
    } catch (err) {
      container.innerHTML = `<div style="padding:20px; color:var(--danger);">Error: ${this.escapeHtml(err.message)}</div>`;
    }
  },

  // 7. INVENTORY MODULE
  async renderInventoryView() {
    const container = document.getElementById("view-content");
    container.innerHTML = `<div style="text-align:center; padding:40px;">Loading inventory...</div>`;

    try {
      const ingredients = await ApiClient.getIngredients();
      const alerts = await ApiClient.getLowStockAlerts();

      container.innerHTML = `
        ${alerts.length > 0 ? `
          <div style="background:#FEE2E2; border:1px solid #F87171; padding:16px; border-radius:8px; margin-bottom:20px; color:#991B1B;">
            ⚠️ <b>Low Stock Warning:</b> ${alerts.map(a => `${this.escapeHtml(a.name)} (${a.current_stock} ${this.escapeHtml(a.unit)} remaining, reorder at ${a.reorder_level})`).join(" · ")}
          </div>
        ` : ''}

        <div class="card">
          <div class="card-header">
            <span class="card-title">Kitchen Raw Materials &amp; Inventory (${ingredients.length})</span>
          </div>
          <div class="table-responsive">
            <table class="data-table">
              <thead>
                <tr>
                  <th>Item Name</th>
                  <th>Current Stock</th>
                  <th>Unit</th>
                  <th>Reorder Level</th>
                  <th>Unit Cost</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                ${ingredients.map(ing => `
                  <tr>
                    <td><b>${this.escapeHtml(ing.name)}</b></td>
                    <td><b>${ing.current_stock_quantity}</b></td>
                    <td>${this.escapeHtml(ing.unit)}</td>
                    <td>${ing.reorder_level} ${this.escapeHtml(ing.unit)}</td>
                    <td>${this.formatPaise(ing.cost_per_unit_paise)}</td>
                    <td>
                      <span class="badge ${ing.current_stock_quantity <= ing.reorder_level ? 'badge-danger' : 'badge-success'}">
                        ${ing.current_stock_quantity <= ing.reorder_level ? 'LOW STOCK' : 'ADEQUATE'}
                      </span>
                    </td>
                  </tr>
                `).join("")}
              </tbody>
            </table>
          </div>
        </div>
      `;
    } catch (err) {
      container.innerHTML = `<div style="color:var(--danger);">Error: ${this.escapeHtml(err.message)}</div>`;
    }
  },

  // 8. REPORTS MODULE
  async renderReportsView() {
    const container = document.getElementById("view-content");
    container.innerHTML = `<div style="text-align:center; padding:40px;">Generating financial reports...</div>`;

    try {
      const today = new Date().toISOString().split("T")[0];
      const sales = await ApiClient.getSalesReport("2026-01-01", today);
      const gst = await ApiClient.getGstReport();
      const pl = await ApiClient.getProfitLoss();

      container.innerHTML = `
        <div class="metrics-grid">
          <div class="metric-card">
            <span class="metric-title">Taxable Turnover</span>
            <div class="metric-value">${this.formatPaise(gst.taxable_turnover_paise)}</div>
            <div class="metric-footer">B2C Invoices: ${gst.b2c_invoices_count}</div>
          </div>
          <div class="metric-card">
            <span class="metric-title">GST Tax Liability</span>
            <div class="metric-value" style="color:var(--warning);">${this.formatPaise(gst.total_gst_liability_paise)}</div>
            <div class="metric-footer">CGST: ${this.formatPaise(gst.cgst_liability_paise)} | SGST: ${this.formatPaise(gst.sgst_liability_paise)}</div>
          </div>
          <div class="metric-card">
            <span class="metric-title">Net Business Profit</span>
            <div class="metric-value" style="color:var(--success);">${this.formatPaise(pl.net_profit_paise)}</div>
            <div class="metric-footer">Operating Margin: ${pl.profit_margin_percent}%</div>
          </div>
        </div>

        <div class="card">
          <div class="card-header">
            <span class="card-title">Recent Invoices Ledger (${sales.records.length})</span>
            ${this.isAdmin() ? `<button type="button" class="btn btn-primary btn-sm" onclick="App.showGstSettingsModal()">Set GST Rates</button>` : ""}
          </div>
          <div class="table-responsive">
            <table class="data-table">
              <thead>
                <tr>
                  <th>Invoice #</th>
                  <th>Date</th>
                  <th>Customer</th>
                  <th>Type</th>
                  <th>Subtotal</th>
                  <th>GST</th>
                  <th>Total</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                ${sales.records.length === 0 ? `
                  <tr><td colspan="8" style="text-align:center; color:var(--text-muted); padding:24px;">No invoices recorded for this period.</td></tr>
                ` : sales.records.map(r => `
                  <tr>
                    <td><b>${this.escapeHtml(r.invoice_number)}</b></td>
                    <td>${this.escapeHtml(r.date)}</td>
                    <td>${this.escapeHtml(r.customer_name)}</td>
                    <td><span class="badge badge-neutral">${this.escapeHtml(r.type)}</span></td>
                    <td>${this.formatPaise(r.subtotal_paise)}</td>
                    <td>${this.formatPaise(r.tax_paise)}</td>
                    <td><b>${this.formatPaise(r.total_paise)}</b></td>
                    <td><span class="badge ${r.status === 'paid' ? 'badge-success' : (r.status === 'partial' ? 'badge-warning' : 'badge-neutral')}">${this.escapeHtml(r.status)}</span></td>
                  </tr>
                `).join("")}
              </tbody>
            </table>
          </div>
        </div>
      `;
    } catch (err) {
      container.innerHTML = `<div style="color:var(--danger);">Error: ${this.escapeHtml(err.message)}</div>`;
    }
  },

  async showGstSettingsModal() {
    if (!this.isAdmin()) {
      this.showToast("Only admins can configure GST rates.", "warning");
      return;
    }

    const modal = document.getElementById("main-modal");
    const container = document.getElementById("modal-container");
    modal.style.display = "flex";
    container.innerHTML = `<div style="padding:28px; text-align:center;">Loading GST settings...</div>`;

    try {
      const data = await ApiClient.getGstSettings();
      const halfRest = (Number(data.restaurant_gst_rate || 0) / 2).toFixed(2).replace(/\.00$/, "");

      container.innerHTML = `
        <div class="modal-header">
          <b>Admin GST Rate Settings</b>
          <button type="button" style="border:none; background:none; font-size:20px; cursor:pointer;" onclick="App.closeModal()">✕</button>
        </div>
        <form id="gst-settings-form">
          <div class="modal-body">
            <div class="form-group">
              <label class="form-label" for="gst-restaurant-rate">Restaurant / Food Menu GST Rate (%)</label>
              <div style="display:flex; gap:12px; align-items:center;">
                <input type="number" id="gst-restaurant-rate" class="form-control" style="max-width:140px;" required min="0" max="28" step="0.5" value="${data.restaurant_gst_rate}" />
                <span id="gst-restaurant-split" style="font-size:12px; color:var(--text-muted);">
                  CGST: ${halfRest}% + SGST: ${halfRest}%
                </span>
              </div>
              <label class="checkbox-inline" style="margin-top:8px;">
                <input type="checkbox" id="gst-apply-all-menu" checked />
                <span>Apply this GST rate to all ${data.menu_items_count} Food Menu items</span>
              </label>
            </div>

            <hr style="border:none; border-top:1px solid var(--border); margin:16px 0;" />

            <div class="form-group">
              <label class="form-label" for="gst-room-default-rate">Default Hotel Room GST Rate (%)</label>
              <div style="display:flex; gap:12px; align-items:center;">
                <input type="number" id="gst-room-default-rate" class="form-control" style="max-width:140px;" required min="0" max="28" step="0.5" value="${data.hotel_room_gst_rate}" />
                <label class="checkbox-inline">
                  <input type="checkbox" id="gst-apply-all-rooms" />
                  <span>Apply default to all Room Categories</span>
                </label>
              </div>
            </div>

            <div class="form-group" style="margin-bottom:0;">
              <label class="form-label">Room Category GST Rates (%)</label>
              <div style="display:flex; flex-direction:column; gap:8px;">
                ${(data.room_categories || []).map((cat) => `
                  <div style="display:flex; justify-content:space-between; align-items:center; gap:12px; padding:8px 10px; background:#F8FAFC; border:1px solid var(--border); border-radius:8px;">
                    <div>
                      <div style="font-weight:600; font-size:13px;">${this.escapeHtml(cat.name)}</div>
                      <div style="font-size:11px; color:var(--text-muted);">${this.escapeHtml(cat.code)} · ${this.formatPaise(cat.base_price_paise)}/night</div>
                    </div>
                    <input
                      type="number"
                      class="form-control gst-room-cat-input"
                      data-cat-id="${this.escapeHtml(cat.id)}"
                      style="max-width:100px;"
                      required
                      min="0"
                      max="28"
                      step="0.5"
                      value="${cat.tax_rate_percent}"
                    />
                  </div>
                `).join("")}
              </div>
            </div>
          </div>
          <div class="modal-footer">
            <button type="button" class="btn btn-outline" onclick="App.closeModal()">Cancel</button>
            <button type="submit" class="btn btn-primary">Save GST Rates</button>
          </div>
        </form>
      `;

      const restInput = document.getElementById("gst-restaurant-rate");
      const splitEl = document.getElementById("gst-restaurant-split");
      restInput.addEventListener("input", () => {
        const val = parseFloat(restInput.value || "0");
        const half = (Math.max(0, val) / 2).toFixed(2).replace(/\.00$/, "");
        splitEl.textContent = `CGST: ${half}% + SGST: ${half}%`;
      });

      const roomDefaultInput = document.getElementById("gst-room-default-rate");
      const applyAllRoomsCb = document.getElementById("gst-apply-all-rooms");
      const syncRoomCategoryInputs = () => {
        if (!applyAllRoomsCb.checked) return;
        const val = roomDefaultInput.value;
        document.querySelectorAll(".gst-room-cat-input").forEach((inp) => {
          inp.value = val;
        });
      };
      applyAllRoomsCb.addEventListener("change", syncRoomCategoryInputs);
      roomDefaultInput.addEventListener("input", syncRoomCategoryInputs);

      document.getElementById("gst-settings-form").addEventListener("submit", async (e) => {
        e.preventDefault();
        const restaurantGstRate = parseFloat(restInput.value || "0");
        const hotelRoomGstRate = parseFloat(roomDefaultInput.value || "0");
        const applyToAllMenu = document.getElementById("gst-apply-all-menu").checked;
        const applyToAllRooms = applyAllRoomsCb.checked;

        const roomCategoryRates = [];
        document.querySelectorAll(".gst-room-cat-input").forEach((inp) => {
          roomCategoryRates.push({
            id: inp.dataset.catId,
            tax_rate_percent: parseFloat(inp.value || "0")
          });
        });

        try {
          await ApiClient.updateGstSettings({
            restaurant_gst_rate: restaurantGstRate,
            hotel_room_gst_rate: hotelRoomGstRate,
            apply_to_all_menu_items: applyToAllMenu,
            apply_to_all_room_categories: applyToAllRooms,
            room_category_rates: roomCategoryRates
          });
          this.closeModal();
          this.showToast("GST rates updated successfully", "success");
          this.navigate(this.activeModule);
        } catch (err) {
          this.showToast(err.message || "Failed to update GST rates", "danger");
        }
      });
    } catch (err) {
      container.innerHTML = `<div style="padding:20px; color:var(--danger);">Error: ${this.escapeHtml(err.message)}</div>`;
    }
  },
  async renderUsersCustomersView() {
    const container = document.getElementById("view-content");
    container.innerHTML = `<div style="text-align:center; padding:40px;">Loading users and customers...</div>`;

    try {
      const [users, customers] = await Promise.all([
        ApiClient.getUsers(),
        ApiClient.getCustomers()
      ]);

      this._directoryState = { users, customers, search: "" };

      container.innerHTML = `
        <div class="filter-bar" style="margin-bottom:20px;">
          <input
            type="text"
            id="directory-search-input"
            class="form-control"
            placeholder="Search users or customers by name, username, phone, email, or role..."
            style="max-width:460px;"
          />
        </div>
        <div id="users-customers-tables"></div>
      `;

      document.getElementById("directory-search-input").addEventListener("input", (e) => {
        this._directoryState.search = String(e.target.value || "").trim().toLowerCase();
        this.renderUsersCustomersTables();
      });

      this.renderUsersCustomersTables();
    } catch (err) {
      container.innerHTML = `<div style="color:var(--danger);">Error: ${this.escapeHtml(err.message)}</div>`;
    }
  },

  renderUsersCustomersTables() {
    const wrap = document.getElementById("users-customers-tables");
    if (!wrap || !this._directoryState) return;

    const q = this._directoryState.search;
    const filteredUsers = this._directoryState.users.filter((u) => {
      if (!q) return true;
      return [u.full_name, u.username, u.email, u.phone, u.role]
        .some((v) => String(v || "").toLowerCase().includes(q));
    });

    const filteredCustomers = this._directoryState.customers.filter((c) => {
      if (!q) return true;
      return [c.name, c.phone, c.email, c.customer_type, c.id_proof_type, c.id_proof_number, c.gstin]
        .some((v) => String(v || "").toLowerCase().includes(q));
    });

    wrap.innerHTML = `
      <div class="card" style="margin-bottom:24px;">
        <div class="card-header">
          <span class="card-title">Staff Users (${filteredUsers.length})</span>
        </div>
        <div class="table-responsive">
          <table class="data-table">
            <thead>
              <tr>
                <th>Full Name</th>
                <th>Username</th>
                <th>Role</th>
                <th>Email</th>
                <th>Phone</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              ${filteredUsers.length ? filteredUsers.map((u) => `
                <tr>
                  <td><b>${this.escapeHtml(u.full_name)}</b></td>
                  <td>${this.escapeHtml(u.username)}</td>
                  <td><span class="badge badge-info">${this.escapeHtml(String(u.role || "").toUpperCase())}</span></td>
                  <td>${this.escapeHtml(u.email)}</td>
                  <td>${this.escapeHtml(u.phone || "-")}</td>
                  <td>
                    <span class="badge ${u.is_active ? "badge-success" : "badge-danger"}">
                      ${u.is_active ? "ACTIVE" : "INACTIVE"}
                    </span>
                  </td>
                </tr>
              `).join("") : `<tr><td colspan="6" style="text-align:center; color:var(--text-muted);">No matching staff users found.</td></tr>`}
            </tbody>
          </table>
        </div>
      </div>

      <div class="card">
        <div class="card-header">
          <span class="card-title">Customers (${filteredCustomers.length})</span>
        </div>
        <div class="table-responsive">
          <table class="data-table">
            <thead>
              <tr>
                <th>Name</th>
                <th>Phone</th>
                <th>Email</th>
                <th>Type</th>
                <th>ID Proof</th>
                <th>GSTIN</th>
                <th>Outstanding Balance</th>
              </tr>
            </thead>
            <tbody>
              ${filteredCustomers.length ? filteredCustomers.map((c) => `
                <tr>
                  <td><b>${this.escapeHtml(c.name)}</b></td>
                  <td>${this.escapeHtml(c.phone)}</td>
                  <td>${this.escapeHtml(c.email || "-")}</td>
                  <td><span class="badge badge-secondary">${this.escapeHtml(String(c.customer_type || "regular").toUpperCase())}</span></td>
                  <td>${c.id_proof_type ? `${this.escapeHtml(c.id_proof_type)}: ${this.escapeHtml(c.id_proof_number || "")}` : "-"}</td>
                  <td>${this.escapeHtml(c.gstin || "-")}</td>
                  <td><b>${this.formatPaise(c.outstanding_balance_paise || 0)}</b></td>
                </tr>
              `).join("") : `<tr><td colspan="7" style="text-align:center; color:var(--text-muted);">No matching customers found.</td></tr>`}
            </tbody>
          </table>
        </div>
      </div>
    `;
  },

  // MODAL HANDLERS
  renderBillBreakdownHtml(preview) {
    const taxRates = [...new Set((preview.items || []).map((i) => Number(i.tax_rate_percent || 0)).filter((r) => r > 0))];
    const halfRateLabel = taxRates.length === 1 ? ` (${taxRates[0] / 2}%)` : "";

    return `
      <div style="margin-bottom:14px; font-size:13px; color:var(--text-muted); display:flex; justify-content:space-between; flex-wrap:wrap; gap:8px;">
        <span>Guest: <b style="color:var(--primary);">${this.escapeHtml(preview.customer_name || "Guest")}</b> (${this.escapeHtml(preview.customer_phone || "Walk-in")})</span>
        <span>${preview.room_number ? `Room ${this.escapeHtml(preview.room_number)}` : (preview.table_number ? `Table ${this.escapeHtml(preview.table_number)}` : "")}</span>
      </div>

      <div class="table-responsive" style="margin-bottom:16px;">
        <table class="data-table">
          <thead>
            <tr>
              <th>Description</th>
              <th>Qty</th>
              <th>Rate</th>
              <th>GST</th>
              <th>Total</th>
            </tr>
          </thead>
          <tbody>
            ${(preview.items || []).map((i) => `
              <tr>
                <td>${this.escapeHtml(i.description)}</td>
                <td>${i.quantity}</td>
                <td>${this.formatPaise(i.unit_price_paise)}</td>
                <td>${this.formatPaise(i.tax_paise)}</td>
                <td><b>${this.formatPaise(i.total_paise)}</b></td>
              </tr>
            `).join("")}
          </tbody>
        </table>
      </div>

      <div style="background:#F8FAFC; padding:14px 16px; border-radius:8px; display:flex; flex-direction:column; gap:6px; font-size:13px; margin-bottom:16px;">
        <div style="display:flex; justify-content:space-between;">
          <span>Subtotal:</span>
          <b>${this.formatPaise(preview.subtotal_paise)}</b>
        </div>
        <div style="display:flex; justify-content:space-between;">
          <span>CGST${halfRateLabel}:</span>
          <span>${this.formatPaise(preview.cgst_paise)}</span>
        </div>
        <div style="display:flex; justify-content:space-between;">
          <span>SGST${halfRateLabel}:</span>
          <span>${this.formatPaise(preview.sgst_paise)}</span>
        </div>
        ${preview.advance_paid_paise > 0 ? `
          <div style="display:flex; justify-content:space-between; color:var(--success);">
            <span>Advance Deposit Paid:</span>
            <b>-${this.formatPaise(preview.advance_paid_paise)}</b>
          </div>
        ` : ""}
        <div style="display:flex; justify-content:space-between; font-size:16px; margin-top:6px; padding-top:8px; border-top:1px solid #E2E8F0; color:var(--primary);">
          <b>Net Payable Balance:</b>
          <b id="folio-net-payable" style="color:var(--danger);">${this.formatPaise(preview.net_payable_paise)}</b>
        </div>
      </div>
    `;
  },

  async showCheckOutModal(roomBookingId) {
    const modal = document.getElementById("main-modal");
    const container = document.getElementById("modal-container");
    modal.style.display = "flex";
    container.innerHTML = `<div style="padding:40px; text-align:center;">Preparing guest checkout bill...</div>`;

    try {
      const params = { room_booking_id: roomBookingId };
      const preview = await ApiClient.getBillingPreview(params);
      this._pendingFolio = { params, preview };
      this.openInvoiceSettlementModal({ checkoutMode: true });
    } catch (err) {
      container.innerHTML = `<div style="padding:20px; color:var(--danger);">Error: ${this.escapeHtml(err.message)}</div>`;
    }
  },

  async showFolioModal(params) {
    const modal = document.getElementById("main-modal");
    const container = document.getElementById("modal-container");
    modal.style.display = "flex";
    container.innerHTML = `<div style="padding:40px; text-align:center;">Compiling live combined folio...</div>`;

    try {
      const preview = await ApiClient.getBillingPreview(params);
      this._pendingFolio = { params, preview };
      const isRoomFolio = Boolean(params.room_booking_id);
      const isReceptionist = this.isReceptionist();
      const canSettle = !isReceptionist || isRoomFolio;

      container.innerHTML = `
        <div class="modal-header">
          <b style="font-size:18px;">${isRoomFolio ? "Room Stay & Folio Summary" : "Billing Folio Summary"}: ${preview.room_number ? "Room " + this.escapeHtml(preview.room_number) : "Table " + this.escapeHtml(preview.table_number || "")}</b>
          <button style="border:none; background:none; font-size:20px; cursor:pointer;" onclick="App.closeModal()">✕</button>
        </div>
        <div class="modal-body">
          ${this.renderBillBreakdownHtml(preview)}
        </div>
        <div class="modal-footer">
          <button class="btn btn-outline" onclick="App.closeModal()">Close</button>
          ${isRoomFolio ? `
            <button class="btn btn-outline" onclick="App.showRoomChargeModal('${this.escapeHtml(params.room_booking_id)}')">+ Add Room Charge</button>
            ${!this.isCashier() ? `<button class="btn btn-primary" onclick="App.showTransferRoomModal('${this.escapeHtml(params.room_booking_id)}')">Transfer Room</button>` : ""}
          ` : ""}
          ${canSettle ? `
            <button class="btn btn-accent" onclick="App.openInvoiceSettlementModal({ checkoutMode: ${isRoomFolio ? "true" : "false"} })">${isRoomFolio ? "Check Out &amp; Pay" : "Generate Invoice &amp; Pay"}</button>
          ` : ""}
        </div>
      `;
    } catch (err) {
      container.innerHTML = `<div style="padding:20px; color:var(--danger);">Error: ${this.escapeHtml(err.message)}</div>`;
    }
  },

  openInvoiceSettlementModal(options = {}) {
    if (!this._pendingFolio) return;
    const { params, preview } = this._pendingFolio;
    const isRoomCheckout = Boolean(options.checkoutMode || params.room_booking_id);
    const container = document.getElementById("modal-container");
    const baseNetPaise = Math.max(0, Number(preview.net_payable_paise || 0));

    container.innerHTML = `
      <div class="modal-header">
        <b>${isRoomCheckout ? "Guest Check-Out: Bill &amp; Payment" : "Settle Invoice &amp; Record Payment"}</b>
        <button type="button" style="border:none; background:none; font-size:20px; cursor:pointer;" onclick="App.closeModal()">✕</button>
      </div>
      <form id="invoice-settlement-form">
        <div class="modal-body">
          ${this.renderBillBreakdownHtml(preview)}

          <div class="auth-grid-2">
            <div class="form-group">
              <label class="form-label" for="inv-discount">Discount (₹)</label>
              <input type="number" id="inv-discount" class="form-control" min="0" max="${(baseNetPaise / 100).toFixed(2)}" step="0.01" value="0" />
            </div>
            <div class="form-group">
              <label class="form-label" for="inv-discount-reason">Discount Reason (Optional)</label>
              <input type="text" id="inv-discount-reason" class="form-control" placeholder="e.g. Corporate / Loyalty" />
            </div>
          </div>

          <div class="auth-grid-2">
            <div class="form-group">
              <label class="form-label" for="inv-pay-method">Payment Method</label>
              <select id="inv-pay-method" class="form-control" ${baseNetPaise > 0 ? "required" : ""}>
                <option value="" ${baseNetPaise > 0 ? "selected" : ""} disabled>-- Select Payment Method --</option>
                <option value="cash" ${baseNetPaise === 0 ? "selected" : ""}>Cash</option>
                <option value="upi">UPI</option>
                <option value="card_credit">Credit Card</option>
                <option value="card_debit">Debit Card</option>
                <option value="bank_transfer">Bank Transfer</option>
              </select>
            </div>
            <div class="form-group">
              <label class="form-label" for="inv-pay-amount">Amount Collected (₹)</label>
              <input type="number" id="inv-pay-amount" class="form-control" min="0" step="0.01" value="${(baseNetPaise / 100).toFixed(2)}" required />
            </div>
          </div>

          <div class="form-group" style="margin-bottom:${isRoomCheckout ? "14px" : "0"};">
            <label class="form-label" for="inv-pay-ref">Transaction Reference (Optional)</label>
            <input type="text" id="inv-pay-ref" class="form-control" placeholder="e.g. UPI/TXN/12345" />
          </div>

          ${isRoomCheckout ? `
            <div class="form-group" style="margin-bottom:0;">
              <label class="form-label" for="inv-room-status">Room Status After Check-Out</label>
              <select id="inv-room-status" class="form-control">
                <option value="cleaning">Housekeeping / Cleaning</option>
                <option value="available">Available (Ready for Check-In)</option>
              </select>
            </div>
          ` : ""}
        </div>
        <div class="modal-footer">
          <button type="button" class="btn btn-outline" onclick="App.showFolioModal(App._pendingFolio.params)">${isRoomCheckout ? "View Room Actions" : "Back"}</button>
          <button type="submit" id="inv-confirm-btn" class="btn btn-accent">${isRoomCheckout ? "Confirm Check-Out &amp; Payment" : "Confirm Invoice &amp; Payment"}</button>
        </div>
      </form>
    `;

    const discountInput = document.getElementById("inv-discount");
    const payAmountInput = document.getElementById("inv-pay-amount");
    const payMethodSelect = document.getElementById("inv-pay-method");
    const netPayableEl = document.getElementById("folio-net-payable");

    const syncPaymentRequirement = () => {
      const amountPaise = Math.max(0, Math.round(parseFloat(payAmountInput.value || "0") * 100));
      payMethodSelect.required = amountPaise > 0;
    };

    discountInput.addEventListener("input", () => {
      const discPaise = Math.max(0, Math.round(parseFloat(discountInput.value || "0") * 100));
      const duePaise = Math.max(0, baseNetPaise - discPaise);
      payAmountInput.value = (duePaise / 100).toFixed(2);
      if (netPayableEl) netPayableEl.textContent = this.formatPaise(duePaise);
      syncPaymentRequirement();
    });
    payAmountInput.addEventListener("input", syncPaymentRequirement);

    document.getElementById("invoice-settlement-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const payAmountPaise = Math.max(0, Math.round(parseFloat(payAmountInput.value || "0") * 100));
      const paymentMethod = payMethodSelect.value;
      if (payAmountPaise > 0 && !paymentMethod) {
        this.showToast("Please select a payment method to complete check-out.", "warning");
        payMethodSelect.focus();
        return;
      }

      const confirmBtn = document.getElementById("inv-confirm-btn");
      confirmBtn.disabled = true;
      confirmBtn.textContent = "Processing...";

      const discountPaise = Math.max(0, Math.round(parseFloat(discountInput.value || "0") * 100));
      const discountReason = document.getElementById("inv-discount-reason").value.trim() || null;
      const txRef = document.getElementById("inv-pay-ref").value.trim() || null;
      const roomStatusAfterCheckout = isRoomCheckout
        ? (document.getElementById("inv-room-status")?.value || "cleaning")
        : undefined;

      await this.finalizeInvoice({
        ...params,
        discount_paise: discountPaise,
        discount_reason: discountReason,
        ...(isRoomCheckout ? { room_status_after_checkout: roomStatusAfterCheckout } : {}),
        _payment: payAmountPaise > 0 ? {
          payment_method: paymentMethod,
          amount_paise: payAmountPaise,
          transaction_reference: txRef
        } : null
      }, {
        checkoutMode: isRoomCheckout,
        checkoutRoom: isRoomCheckout ? {
          id: preview.room_id,
          number: preview.room_number,
          status: roomStatusAfterCheckout
        } : null,
        restaurantTable: !isRoomCheckout && (preview.table_id || preview.table_number) ? {
          id: preview.table_id || null,
          number: preview.table_number || ""
        } : null
      });
    });
  },

  async finalizeInvoice(params, options = {}) {
    try {
      const { _payment, ...invoicePayload } = params;
      const invoice = await ApiClient.createInvoice(invoicePayload);
      if (_payment && _payment.amount_paise > 0) {
        await ApiClient.recordPayment({
          invoice_id: invoice.id,
          payment_type: _payment.amount_paise >= invoice.net_payable_paise ? "settlement" : "partial",
          payment_method: _payment.payment_method,
          amount_paise: _payment.amount_paise,
          transaction_reference: _payment.transaction_reference
        });
      }
      this.showToast(
        options.checkoutMode
          ? `Guest checked out! Invoice ${invoice.invoice_number} settled.`
          : `Invoice ${invoice.invoice_number} settled!`,
        "success"
      );
      this.refreshBillRequestsBadge();

      // Show Thermal Receipt preview modal
      const receipt = await ApiClient.getThermalReceiptText(invoice.id);
      const showMarkRoomBtn = !this.isCashier() && options.checkoutMode && options.checkoutRoom?.id && options.checkoutRoom?.status !== "available";
      const tableId = options.restaurantTable?.id || invoice.table_id || null;
      const tableNumber = options.restaurantTable?.number || invoice.table_number || "";
      const showMarkTableBtn = !options.checkoutMode && Boolean(tableId);
      const container = document.getElementById("modal-container");
      container.innerHTML = `
        <div class="modal-header">
          <b>Thermal Receipt Preview (80mm)</b>
          <button style="border:none; background:none; font-size:20px; cursor:pointer;" onclick="App.closeModal()">✕</button>
        </div>
        <div class="modal-body" style="background:#F1F5F9; padding:20px; text-align:center;">
          <div class="receipt-paper">${this.escapeHtml(receipt.receipt_text)}</div>
        </div>
        <div class="modal-footer">
          <button class="btn btn-outline" onclick="App.closeModal()">Close</button>
          ${showMarkRoomBtn ? `
            <button type="button" id="receipt-mark-available-btn" class="btn btn-accent" onclick="App.markRoomAvailableFromCheckout('${this.escapeHtml(options.checkoutRoom.id)}', '${this.escapeHtml(options.checkoutRoom.number || "")}')">✓ Mark Room Available</button>
          ` : ""}
          ${showMarkTableBtn ? `
            <button type="button" id="receipt-mark-table-available-btn" class="btn btn-accent" onclick="App.markTableAvailableFromBilling('${this.escapeHtml(tableId)}', '${this.escapeHtml(tableNumber)}')">✓ Mark Table Available</button>
          ` : ""}
          <button class="btn btn-primary" onclick="window.print()">🖨️ Direct Print</button>
        </div>
      `;
      this.navigate(this.activeModule);
    } catch (err) {
      this.showToast(`Failed: ${err.message}`, "danger");
      const btn = document.getElementById("inv-confirm-btn");
      if (btn) {
        btn.disabled = false;
        btn.textContent = options.checkoutMode ? "Confirm Check-Out & Payment" : "Confirm Invoice & Payment";
      }
    }
  },

  async showCheckInModal(preSelectedRoomId = null) {
    const modal = document.getElementById("main-modal");
    const container = document.getElementById("modal-container");
    modal.style.display = "flex";
    container.innerHTML = `<div style="padding:40px; text-align:center;">Loading available rooms...</div>`;

    try {
      const rooms = await ApiClient.getRooms("available");
      const twoDaysLater = new Date();
      twoDaysLater.setDate(twoDaysLater.getDate() + 2);

      container.innerHTML = `
        <div class="modal-header">
          <b>New Guest Room Check-In</b>
          <button style="border:none; background:none; font-size:20px; cursor:pointer;" onclick="App.closeModal()">✕</button>
        </div>
        <form id="checkin-form">
          <div class="modal-body">
            ${rooms.length === 0 ? `
              <div class="auth-error" style="display:block;">No available rooms right now. Update a cleaned room or transfer an existing stay first.</div>
            ` : ""}
            <div class="auth-grid-2">
              <div class="form-group">
                <label class="form-label" for="chk-name">Guest Full Name</label>
                <input type="text" id="chk-name" class="form-control" required placeholder="Guest Name" />
              </div>
              <div class="form-group">
                <label class="form-label" for="chk-phone">Mobile Number</label>
                <input type="tel" id="chk-phone" class="form-control" required inputmode="numeric" maxlength="10" pattern="\\d{10}" title="Enter an exact 10-digit mobile number" placeholder="10-digit mobile" />
              </div>
            </div>

            <div class="auth-grid-2">
              <div class="form-group">
                <label class="form-label" for="chk-id-type">ID Proof Type</label>
                <select id="chk-id-type" class="form-control" required>
                  <option value="">Select ID Type</option>
                  <option value="Aadhaar">Aadhaar</option>
                  <option value="Passport">Passport</option>
                  <option value="Driving License">Driving License</option>
                  <option value="Voter ID">Voter ID</option>
                </select>
              </div>
              <div class="form-group">
                <label class="form-label" for="chk-id-num">ID Proof Number</label>
                <input type="text" id="chk-id-num" class="form-control" required placeholder="ID Number" />
              </div>
            </div>

            <div class="form-group">
              <label class="form-label" for="chk-room">Select Room</label>
              <select id="chk-room" class="form-control" required ${rooms.length === 0 ? "disabled" : ""}>
                ${rooms.map((r) => `
                  <option value="${this.escapeHtml(r.id)}" ${r.id === preSelectedRoomId ? "selected" : ""}>
                    Room ${this.escapeHtml(r.room_number)} (${this.escapeHtml(r.category ? r.category.name : "Standard")} - ${this.formatPaise(r.category ? r.category.base_price_paise : 250000)}/night)
                  </option>
                `).join("")}
              </select>
            </div>

            <div class="auth-grid-2">
              <div class="form-group">
                <label class="form-label" for="chk-date">Expected Check-out Date</label>
                <input type="date" id="chk-date" class="form-control" required value="${twoDaysLater.toISOString().split("T")[0]}" />
              </div>
              <div class="form-group">
                <label class="form-label" for="chk-email">Email</label>
                <input type="email" id="chk-email" class="form-control" required placeholder="guest@example.com" />
              </div>
            </div>

            <div class="auth-grid-2">
              <div class="form-group">
                <label class="form-label" for="chk-adults">Adults</label>
                <input type="number" id="chk-adults" class="form-control" value="1" min="1" max="10" required />
              </div>
              <div class="form-group">
                <label class="form-label" for="chk-children">Children</label>
                <input type="number" id="chk-children" class="form-control" value="0" min="0" max="10" required />
              </div>
            </div>

            <div class="auth-grid-2">
              <div class="form-group">
                <label class="form-label" for="chk-male">Male</label>
                <input type="number" id="chk-male" class="form-control" value="0" min="0" max="20" required />
              </div>
              <div class="form-group">
                <label class="form-label" for="chk-female">Female</label>
                <input type="number" id="chk-female" class="form-control" value="0" min="0" max="20" required />
              </div>
            </div>

            <div class="auth-grid-2">
              <div class="form-group">
                <label class="form-label" for="chk-advance">Advance Deposit (₹)</label>
                <input type="number" id="chk-advance" class="form-control" value="1000" min="0" step="1" />
              </div>
              <div class="form-group">
                <label class="form-label" for="chk-pay-method">Payment Method</label>
                <select id="chk-pay-method" class="form-control">
                  <option value="cash">Cash</option>
                  <option value="upi">UPI</option>
                  <option value="card_credit">Credit Card</option>
                  <option value="card_debit">Debit Card</option>
                </select>
              </div>
            </div>

            <div class="form-group" style="margin-bottom:0;">
              <label class="form-label" for="chk-requests">Special Requests (Optional)</label>
              <input type="text" id="chk-requests" class="form-control" placeholder="e.g. Early breakfast, extra pillows" />
            </div>
          </div>
          <div class="modal-footer">
            <button type="button" class="btn btn-outline" onclick="App.closeModal()">Cancel</button>
            <button type="submit" class="btn btn-primary" ${rooms.length === 0 ? "disabled" : ""}>Complete Check-in</button>
          </div>
        </form>
      `;

      const phoneInput = document.getElementById("chk-phone");
      phoneInput.addEventListener("input", () => {
        const digitsOnly = String(phoneInput.value || "").replace(/\D/g, "").slice(0, 10);
        if (phoneInput.value !== digitsOnly) {
          phoneInput.value = digitsOnly;
        }
        if (typeof phoneInput.setCustomValidity === "function") {
          phoneInput.setCustomValidity("");
        }
      });

      document.getElementById("checkin-form").addEventListener("submit", async (e) => {
        e.preventDefault();
        const customerPhone = String(phoneInput.value || "").trim();
        if (!/^\d{10}$/.test(customerPhone)) {
          this.showToast("Mobile number must be exactly 10 digits.", "warning");
          phoneInput.focus();
          return;
        }
        const idTypeInput = document.getElementById("chk-id-type");
        const idNumInput = document.getElementById("chk-id-num");
        const emailInput = document.getElementById("chk-email");
        const customerIdProofType = String(idTypeInput.value || "").trim();
        const customerIdProofNumber = String(idNumInput.value || "").trim();
        const customerEmail = String(emailInput.value || "").trim();

        if (!customerIdProofType) {
          this.showToast("Please select an ID Proof Type.", "warning");
          idTypeInput.focus();
          return;
        }
        if (!customerIdProofNumber) {
          this.showToast("ID Proof Number is required.", "warning");
          idNumInput.focus();
          return;
        }
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customerEmail)) {
          this.showToast("Please enter a valid Email address.", "warning");
          emailInput.focus();
          return;
        }

        const payload = {
          customer_name: document.getElementById("chk-name").value.trim(),
          customer_phone: customerPhone,
          customer_email: customerEmail,
          customer_id_proof_type: customerIdProofType,
          customer_id_proof_number: customerIdProofNumber,
          room_id: document.getElementById("chk-room").value,
          expected_check_out_time: new Date(document.getElementById("chk-date").value).toISOString(),
          advance_paid_paise: Math.max(0, Math.round(parseFloat(document.getElementById("chk-advance").value || 0) * 100)),
          advance_payment_method: document.getElementById("chk-pay-method").value || "cash",
          adults_count: Math.max(1, parseInt(document.getElementById("chk-adults").value || "1", 10)),
          children_count: Math.max(0, parseInt(document.getElementById("chk-children").value || "0", 10)),
          male_count: Math.max(0, parseInt(document.getElementById("chk-male").value || "0", 10)),
          female_count: Math.max(0, parseInt(document.getElementById("chk-female").value || "0", 10)),
          special_requests: document.getElementById("chk-requests").value.trim() || null
        };

        try {
          await ApiClient.checkInGuest(payload);
          App.closeModal();
          App.showToast("Guest successfully checked in and room allocated!", "success");
          App.navigate(App.activeModule === "room-bookings" ? "room-bookings" : "rooms");
        } catch (err) {
          this.showToast(`Check-in failed: ${err.message}`, "danger");
        }
      });
    } catch (err) {
      container.innerHTML = `<div style="padding:20px; color:var(--danger);">Error: ${this.escapeHtml(err.message)}</div>`;
    }
  },

  async showRoomStatusModal(roomId) {
    const modal = document.getElementById("main-modal");
    const container = document.getElementById("modal-container");
    modal.style.display = "flex";
    container.innerHTML = `<div style="padding:40px; text-align:center;">Loading room details...</div>`;

    try {
      const rooms = await ApiClient.getRooms();
      const room = rooms.find((r) => r.id === roomId);
      if (!room) {
        container.innerHTML = `<div style="padding:20px; color:var(--danger);">Room not found.</div>`;
        return;
      }

      const statuses = [
        { value: "available", label: "Available (Ready for Check-In)" },
        { value: "reserved", label: "Reserved" },
        { value: "cleaning", label: "Housekeeping / Cleaning" },
        { value: "maintenance", label: "Maintenance" }
      ];

      container.innerHTML = `
        <div class="modal-header">
          <b>Manage Room ${this.escapeHtml(room.room_number)} Status</b>
          <button type="button" style="border:none; background:none; font-size:20px; cursor:pointer;" onclick="App.closeModal()">✕</button>
        </div>
        <form id="room-status-form">
          <div class="modal-body">
            <div style="margin-bottom:14px; font-size:13px; color:var(--text-muted);">
              Floor ${room.floor} · ${this.escapeHtml(room.category?.name || "Standard")} · Current status: <b>${this.escapeHtml(this.getRoomStatusMeta(room.status).label)}</b>
            </div>
            <div class="form-group">
              <label class="form-label" for="rs-status">New Room Status</label>
              <select id="rs-status" class="form-control" required>
                ${statuses.map((s) => `
                  <option value="${s.value}" ${room.status === s.value ? "selected" : ""}>${s.label}</option>
                `).join("")}
              </select>
            </div>
            <div class="form-group" style="margin-bottom:0;">
              <label class="form-label" for="rs-notes">Housekeeping / Front Desk Notes</label>
              <textarea id="rs-notes" class="form-control" rows="2" placeholder="Optional notes about cleaning, maintenance, or reservation">${this.escapeHtml(room.notes || "")}</textarea>
            </div>
          </div>
          <div class="modal-footer">
            <button type="button" class="btn btn-outline" onclick="App.closeModal()">Cancel</button>
            ${room.status !== "available" ? `
              <button type="button" class="btn btn-accent" onclick="App.closeModal(); App.quickMarkRoomAvailable('${this.escapeHtml(room.id)}', '${this.escapeHtml(room.room_number)}')">Mark Available Now</button>
            ` : ""}
            <button type="submit" class="btn btn-primary">Save Room Status</button>
          </div>
        </form>
      `;

      document.getElementById("room-status-form").addEventListener("submit", async (e) => {
        e.preventDefault();
        const status = document.getElementById("rs-status").value;
        const notes = document.getElementById("rs-notes").value.trim() || null;
        try {
          await ApiClient.updateRoomStatus(room.id, { status, notes });
          this.closeModal();
          this.showToast(`Room ${room.room_number} updated to ${this.getRoomStatusMeta(status).label}`, "success");
          this.navigate(this.activeModule);
        } catch (err) {
          this.showToast(err.message || "Failed to update room status", "danger");
        }
      });
    } catch (err) {
      container.innerHTML = `<div style="padding:20px; color:var(--danger);">Error: ${this.escapeHtml(err.message)}</div>`;
    }
  },

  async showRoomChargeModal(bookingId) {
    const modal = document.getElementById("main-modal");
    const container = document.getElementById("modal-container");
    modal.style.display = "flex";
    container.innerHTML = `<div style="padding:40px; text-align:center;">Loading booking details...</div>`;

    try {
      const bookings = await ApiClient.getActiveBookings();
      const booking = bookings.find((b) => b.id === bookingId);
      if (!booking) {
        container.innerHTML = `<div style="padding:20px; color:var(--danger);">Active booking not found.</div>`;
        return;
      }

      container.innerHTML = `
        <div class="modal-header">
          <b>Add Room Charge — Room ${this.escapeHtml(booking.room?.room_number || "")}</b>
          <button type="button" style="border:none; background:none; font-size:20px; cursor:pointer;" onclick="App.closeModal()">✕</button>
        </div>
        <form id="room-charge-form">
          <div class="modal-body">
            <div style="margin-bottom:14px; font-size:13px; color:var(--text-muted);">
              Booking: <b>${this.escapeHtml(booking.booking_code)}</b> · Guest: <b>${this.escapeHtml(booking.customer?.name || "Guest")}</b>
            </div>
            <div class="form-group">
              <label class="form-label" for="rc-type">Charge Type</label>
              <select id="rc-type" class="form-control" required>
                <option value="extra_bed">Extra Bed</option>
                <option value="additional_guest">Additional Guest</option>
                <option value="laundry">Laundry</option>
                <option value="minibar">Minibar</option>
                <option value="early_checkin">Early Check-in</option>
                <option value="late_checkout">Late Check-out</option>
                <option value="other">Other Room Charge</option>
              </select>
            </div>
            <div class="form-group">
              <label class="form-label" for="rc-desc">Description</label>
              <input type="text" id="rc-desc" class="form-control" required placeholder="e.g. Extra rollaway bed for 1 night" />
            </div>
            <div class="auth-grid-2">
              <div class="form-group" style="margin-bottom:0;">
                <label class="form-label" for="rc-amount">Amount (₹)</label>
                <input type="number" id="rc-amount" class="form-control" required min="1" step="0.01" placeholder="500.00" />
              </div>
              <div class="form-group" style="margin-bottom:0;">
                <label class="form-label" for="rc-tax">Tax (₹)</label>
                <input type="number" id="rc-tax" class="form-control" value="0" min="0" step="0.01" />
              </div>
            </div>
          </div>
          <div class="modal-footer">
            <button type="button" class="btn btn-outline" onclick="App.closeModal()">Cancel</button>
            <button type="submit" class="btn btn-primary">Add Charge to Folio</button>
          </div>
        </form>
      `;

      document.getElementById("room-charge-form").addEventListener("submit", async (e) => {
        e.preventDefault();
        const amountRupees = parseFloat(document.getElementById("rc-amount").value || "0");
        const taxRupees = parseFloat(document.getElementById("rc-tax").value || "0");
        const payload = {
          charge_type: document.getElementById("rc-type").value,
          description: document.getElementById("rc-desc").value.trim(),
          amount_paise: Math.max(0, Math.round(amountRupees * 100)),
          tax_paise: Math.max(0, Math.round(taxRupees * 100))
        };

        try {
          await ApiClient.addRoomCharge(booking.id, payload);
          this.closeModal();
          this.showToast(`Added '${payload.description}' to Room ${booking.room?.room_number || ""}`, "success");
          this.navigate(this.activeModule);
        } catch (err) {
          this.showToast(err.message || "Failed to add room charge", "danger");
        }
      });
    } catch (err) {
      container.innerHTML = `<div style="padding:20px; color:var(--danger);">Error: ${this.escapeHtml(err.message)}</div>`;
    }
  },

  async showTransferRoomModal(bookingId) {
    const modal = document.getElementById("main-modal");
    const container = document.getElementById("modal-container");
    modal.style.display = "flex";
    container.innerHTML = `<div style="padding:40px; text-align:center;">Loading available rooms for transfer...</div>`;

    try {
      const [bookings, availableRooms] = await Promise.all([
        ApiClient.getActiveBookings(),
        ApiClient.getRooms("available")
      ]);
      const booking = bookings.find((b) => b.id === bookingId);
      if (!booking) {
        container.innerHTML = `<div style="padding:20px; color:var(--danger);">Active booking not found.</div>`;
        return;
      }

      container.innerHTML = `
        <div class="modal-header">
          <b>Transfer Room — ${this.escapeHtml(booking.booking_code)}</b>
          <button type="button" style="border:none; background:none; font-size:20px; cursor:pointer;" onclick="App.closeModal()">✕</button>
        </div>
        <form id="transfer-room-form">
          <div class="modal-body">
            <div style="margin-bottom:14px; font-size:13px; color:var(--text-muted);">
              Guest: <b>${this.escapeHtml(booking.customer?.name || "Guest")}</b> · Current Room: <b>Room ${this.escapeHtml(booking.room?.room_number || "-")}</b>
            </div>
            ${availableRooms.length === 0 ? `
              <div class="auth-error" style="display:block;">No available rooms to transfer to right now.</div>
            ` : `
              <div class="form-group" style="margin-bottom:0;">
                <label class="form-label" for="tr-new-room">Select Target Available Room</label>
                <select id="tr-new-room" class="form-control" required>
                  ${availableRooms.map((r) => `
                    <option value="${this.escapeHtml(r.id)}">
                      Room ${this.escapeHtml(r.room_number)} (Floor ${r.floor} · ${this.escapeHtml(r.category?.name || "Standard")} - ${this.formatPaise(r.category ? r.category.base_price_paise : 250000)}/night)
                    </option>
                  `).join("")}
                </select>
                <div class="field-hint">Current Room ${this.escapeHtml(booking.room?.room_number || "")} will automatically be marked for Housekeeping.</div>
              </div>
            `}
          </div>
          <div class="modal-footer">
            <button type="button" class="btn btn-outline" onclick="App.closeModal()">Cancel</button>
            <button type="submit" class="btn btn-primary" ${availableRooms.length === 0 ? "disabled" : ""}>Confirm Transfer</button>
          </div>
        </form>
      `;

      const form = document.getElementById("transfer-room-form");
      if (form && availableRooms.length > 0) {
        form.addEventListener("submit", async (e) => {
          e.preventDefault();
          const newRoomId = document.getElementById("tr-new-room").value;
          try {
            const res = await ApiClient.transferRoom(booking.id, newRoomId);
            this.closeModal();
            this.showToast(res.message || "Guest transferred to new room", "success");
            this.navigate(this.activeModule);
          } catch (err) {
            this.showToast(err.message || "Failed to transfer room", "danger");
          }
        });
      }
    } catch (err) {
      container.innerHTML = `<div style="padding:20px; color:var(--danger);">Error: ${this.escapeHtml(err.message)}</div>`;
    }
  },

  closeModal() {
    document.getElementById("main-modal").style.display = "none";
  },

  showToast(message, type = "info") {
    const container = document.getElementById("toast-container");
    if (!container) return;
    const toast = document.createElement("div");
    toast.style.cssText = `
      background: ${type === 'success' ? '#16A34A' : (type === 'danger' ? '#DC2626' : (type === 'warning' ? '#D97706' : '#172B4D'))};
      color: #FFF; padding: 12px 18px; border-radius: 8px; font-size: 13px; font-weight: 500;
      box-shadow: 0 4px 12px rgba(0,0,0,0.15); display: flex; align-items: center; gap: 8px;
    `;
    toast.innerText = message;
    container.appendChild(toast);
    setTimeout(() => toast.remove(), 4000);
  }
};

window.addEventListener("DOMContentLoaded", () => {
  try {
    App.init();
  } catch (err) {
    console.error("App init failed:", err);
    App.renderLogin();
  }
});
