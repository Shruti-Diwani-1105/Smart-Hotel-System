class WebSocketClient {
  constructor() {
    this.socket = null;
    this.reconnectInterval = 3000;
    this.reconnectTimer = null;
    this.manualDisconnect = false;
    this.listeners = {};
    this.isConnected = false;
  }

  connect() {
    const token = ApiClient.getToken();
    if (!token) return;
    this.manualDisconnect = false;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }

    const wsProtocol = window.location.protocol === "https:" ? "wss:" : "ws:";
    const wsHost = (window.location.host && window.location.origin.startsWith("http"))
      ? window.location.host
      : "127.0.0.1:8000";
    const wsUrl = `${wsProtocol}//${wsHost}/ws${token ? `?token=${token}` : ""}`;

    this.socket = new WebSocket(wsUrl);

    this.socket.onopen = () => {
      console.log("WebSocket connected to on-premise local server");
      this.isConnected = true;
      this.updateStatusBadge(true);
      this.emit("connection_status", { online: true });
    };

    this.socket.onmessage = (event) => {
      try {
        const payload = JSON.parse(event.data);
        console.log("WebSocket event received:", payload);
        this.handleEvent(payload);
      } catch (err) {
        console.error("Failed to parse websocket message:", err);
      }
    };

    this.socket.onclose = () => {
      console.warn("WebSocket disconnected.");
      this.isConnected = false;
      this.updateStatusBadge(false);
      this.emit("connection_status", { online: false });
      if (!this.manualDisconnect && ApiClient.getToken()) {
        this.reconnectTimer = setTimeout(() => this.connect(), this.reconnectInterval);
      }
    };

    this.socket.onerror = (err) => {
      console.error("WebSocket error:", err);
      this.socket.close();
    };
  }

  disconnect() {
    this.manualDisconnect = true;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.socket) {
      this.socket.close();
      this.socket = null;
    }
  }

  on(eventName, callback) {
    if (!this.listeners[eventName]) {
      this.listeners[eventName] = [];
    }
    this.listeners[eventName].push(callback);
  }

  emit(eventName, data) {
    if (this.listeners[eventName]) {
      this.listeners[eventName].forEach((cb) => cb(data));
    }
  }

  handleEvent(payload) {
    const { event, data } = payload;
    
    // Play subtle audio alert for high priority kitchen & cashier events
    if (event === "ORDER_CREATED" || event === "BILL_REQUESTED" || event === "ORDER_READY" || event === "DISH_READY") {
      this.playChime();
    }

    this.emit(event, data);
    this.emit("*", payload);
  }

  playChime() {
    try {
      const audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(587.33, audioCtx.currentTime); // D5
      osc.frequency.setValueAtTime(880.00, audioCtx.currentTime + 0.15); // A5
      gain.gain.setValueAtTime(0.15, audioCtx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + 0.5);
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      osc.start();
      osc.stop(audioCtx.currentTime + 0.5);
    } catch (e) {
      // AudioContext may require user interaction first
    }
  }

  updateStatusBadge(isOnline) {
    const el = document.getElementById("system-status-badge");
    if (el) {
      if (isOnline) {
        el.innerHTML = '<span class="pulse-dot"></span> Local Server Live';
        el.style.color = 'var(--success)';
        el.style.background = 'rgba(22, 163, 74, 0.1)';
      } else {
        el.innerHTML = '<span class="pulse-dot" style="background:var(--danger)"></span> Connecting...';
        el.style.color = 'var(--danger)';
        el.style.background = 'rgba(220, 38, 38, 0.1)';
      }
    }
  }
}

const socketClient = new WebSocketClient();
