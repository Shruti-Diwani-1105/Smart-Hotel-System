import axios from "axios";
import { Platform } from "react-native";

export const cleanHostAndPort = (hostInput: string, defaultPort = 8000) => {
  let clean = (hostInput || "").trim().replace(/^https?:\/\//i, "").replace(/\/.*$/, "");
  let port = defaultPort;
  if (clean.includes(":")) {
    const parts = clean.split(":");
    clean = parts[0];
    port = parseInt(parts[1], 10) || defaultPort;
  }
  return { host: clean, port };
};

// Default to 10.0.2.2 on Android emulator, localhost on iOS/Web
export const DEFAULT_SERVER_HOST = Platform.OS === "android" ? "10.0.2.2" : "localhost";
let serverBaseUrl = `http://${DEFAULT_SERVER_HOST}:8000/api/v1`;

export const setServerHost = (ip: string, port = 8000) => {
  const parsed = cleanHostAndPort(ip, port);
  serverBaseUrl = `http://${parsed.host}:${parsed.port}/api/v1`;
  api.defaults.baseURL = serverBaseUrl;
};

export const api = axios.create({
  baseURL: serverBaseUrl,
  timeout: 8000,
  headers: {
    "Content-Type": "application/json",
  },
});

let authToken = "";

export const setAuthToken = (token: string) => {
  authToken = token;
  api.defaults.headers.common["Authorization"] = `Bearer ${token}`;
};

export const clearAuthToken = () => {
  authToken = "";
  delete api.defaults.headers.common["Authorization"];
};

export const extractApiErrorMessage = (err: any, host: string, port: number, fallback: string) => {
  const isNetwork = err?.message === "Network Error" || !err?.response;
  if (isNetwork) {
    return `Cannot connect to server at http://${host}:${port}. Ensure the backend server is running on your local network.`;
  }
  const detail = err?.response?.data?.detail;
  if (Array.isArray(detail)) {
    const msgs = detail
      .map((item: any) => (item?.msg || "").replace(/^Value error,\s*/i, ""))
      .filter(Boolean);
    if (msgs.length > 0) return msgs.join(". ");
  }
  if (typeof detail === "string" && detail) {
    return detail;
  }
  return err?.message || fallback;
};
