import { Platform } from "react-native";
import * as SQLite from "expo-sqlite";
import { api } from "./api";

export interface QueuedOrder {
  idempotency_key: string;
  order_type: string;
  table_id?: string;
  room_booking_id?: string;
  special_instructions?: string;
  items: {
    menu_item_id: string;
    quantity: number;
    cooking_notes?: string;
  }[];
  timestamp: string;
}

type QueueListener = (count: number) => void;

const STORAGE_KEY = "grand_imperial_offline_orders";
const DB_NAME = "grand_imperial_session.db";

let offlineQueue: QueuedOrder[] = [];
let initialized = false;
let dbPromise: Promise<SQLite.SQLiteDatabase> | null = null;
const listeners = new Set<QueueListener>();

function notifyListeners() {
  const count = offlineQueue.length;
  listeners.forEach((cb) => cb(count));
}

async function getDb(): Promise<SQLite.SQLiteDatabase> {
  if (!dbPromise) {
    dbPromise = (async () => {
      const db = await SQLite.openDatabaseAsync(DB_NAME);
      await db.execAsync(
        "CREATE TABLE IF NOT EXISTS offline_orders_queue (idempotency_key TEXT PRIMARY KEY NOT NULL, payload TEXT NOT NULL, created_at TEXT NOT NULL);"
      );
      return db;
    })();
  }
  return dbPromise;
}

async function persistQueueItem(order: QueuedOrder): Promise<void> {
  if (Platform.OS === "web" && typeof window !== "undefined" && window.localStorage) {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(offlineQueue));
    return;
  }
  try {
    const db = await getDb();
    await db.runAsync(
      "INSERT OR REPLACE INTO offline_orders_queue (idempotency_key, payload, created_at) VALUES (?, ?, ?);",
      [order.idempotency_key, JSON.stringify(order), order.timestamp]
    );
  } catch (err) {
    console.warn("Failed to persist offline order to SQLite:", err);
  }
}

async function clearPersistedQueue(): Promise<void> {
  if (Platform.OS === "web" && typeof window !== "undefined" && window.localStorage) {
    window.localStorage.removeItem(STORAGE_KEY);
    return;
  }
  try {
    const db = await getDb();
    await db.runAsync("DELETE FROM offline_orders_queue;");
  } catch (err) {
    console.warn("Failed to clear persisted offline queue:", err);
  }
}

export async function initOfflineQueue(): Promise<QueuedOrder[]> {
  if (initialized) return offlineQueue;
  try {
    if (Platform.OS === "web" && typeof window !== "undefined" && window.localStorage) {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      offlineQueue = Array.isArray(parsed) ? parsed : [];
    } else {
      const db = await getDb();
      const rows = await db.getAllAsync<{ payload: string }>(
        "SELECT payload FROM offline_orders_queue ORDER BY created_at ASC;"
      );
      offlineQueue = (rows || [])
        .map((r) => {
          try {
            return JSON.parse(r.payload) as QueuedOrder;
          } catch {
            return null;
          }
        })
        .filter((x): x is QueuedOrder => Boolean(x));
    }
  } catch {
    offlineQueue = [];
  }
  initialized = true;
  notifyListeners();
  return offlineQueue;
}

export const subscribeOfflineQueue = (listener: QueueListener): (() => void) => {
  listeners.add(listener);
  listener(offlineQueue.length);
  return () => {
    listeners.delete(listener);
  };
};

export const addToOfflineQueue = async (order: QueuedOrder): Promise<void> => {
  if (!offlineQueue.some((q) => q.idempotency_key === order.idempotency_key)) {
    offlineQueue.push(order);
    await persistQueueItem(order);
    notifyListeners();
  }
};

export const getOfflineQueueCount = (): number => offlineQueue.length;

export const flushOfflineQueue = async (deviceUuid: string) => {
  if (offlineQueue.length === 0) {
    return { synced_count: 0, skipped_duplicate_count: 0 };
  }

  const payload = {
    device_uuid: deviceUuid,
    client_timestamp: new Date().toISOString(),
    queued_orders: offlineQueue,
  };

  try {
    const res = await api.post("/sync/push", payload);
    offlineQueue = [];
    await clearPersistedQueue();
    notifyListeners();
    return res.data;
  } catch (err) {
    console.warn("Failed to flush offline queue:", err);
    throw err;
  }
};
