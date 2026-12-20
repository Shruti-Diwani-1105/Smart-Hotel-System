type ListenerCallback = (data: any) => void;

class MobileSocketManager {
  private socket: WebSocket | null = null;
  private listeners: { [event: string]: ListenerCallback[] } = {};
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private manualDisconnect = false;
  public isConnected = false;

  connect(serverHost = "10.0.2.2:8000", token?: string) {
    this.manualDisconnect = false;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }

    if (this.socket) {
      try {
        this.socket.onclose = null;
        this.socket.close();
      } catch {
        // ignore close errors
      }
      this.socket = null;
    }

    let host = (serverHost || "10.0.2.2:8000").trim().replace(/^https?:\/\//i, "").replace(/^wss?:\/\//i, "").replace(/\/.*$/, "");
    if (!host || host.startsWith(":")) {
      host = `localhost${host || ":8000"}`;
    } else if (!host.includes(":")) {
      host = `${host}:8000`;
    }
    const wsUrl = `ws://${host}/ws${token ? `?token=${token}` : ""}`;
    try {
      this.socket = new WebSocket(wsUrl);
    } catch {
      this.isConnected = false;
      return;
    }

    this.socket.onopen = () => {
      this.isConnected = true;
      this.dispatch("connection", { connected: true });
    };

    this.socket.onmessage = (event) => {
      try {
        const payload = JSON.parse(event.data);
        if (payload.event) {
          this.dispatch(payload.event, payload.data);
        }
      } catch (err) {
        // ignore malformed ping
      }
    };

    this.socket.onclose = () => {
      this.isConnected = false;
      this.dispatch("connection", { connected: false });
      if (!this.manualDisconnect) {
        // Reconnect after 3s
        this.reconnectTimer = setTimeout(() => this.connect(serverHost, token), 3000);
      }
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
    this.isConnected = false;
  }

  on(event: string, callback: ListenerCallback) {
    if (!this.listeners[event]) {
      this.listeners[event] = [];
    }
    this.listeners[event].push(callback);
  }

  off(event: string, callback: ListenerCallback) {
    if (this.listeners[event]) {
      this.listeners[event] = this.listeners[event].filter((cb) => cb !== callback);
    }
  }

  private dispatch(event: string, data: any) {
    if (this.listeners[event]) {
      this.listeners[event].forEach((cb) => cb(data));
    }
  }
}

export const mobileSocket = new MobileSocketManager();
