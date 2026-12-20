import { Platform } from "react-native";
import * as SQLite from "expo-sqlite";
import { UserProfile } from "../types";

export interface PersistedSession {
  user: UserProfile;
  accessToken: string;
  refreshToken: string;
  serverIp: string;
}

const SESSION_KEY = "grand_imperial_auth_session";
const DB_NAME = "grand_imperial_session.db";

let dbPromise: Promise<SQLite.SQLiteDatabase> | null = null;

async function getDb(): Promise<SQLite.SQLiteDatabase> {
  if (!dbPromise) {
    dbPromise = (async () => {
      const db = await SQLite.openDatabaseAsync(DB_NAME);
      await db.execAsync(
        "CREATE TABLE IF NOT EXISTS session_kv (key TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL);"
      );
      return db;
    })();
  }
  return dbPromise;
}

export async function saveSession(session: PersistedSession): Promise<void> {
  const raw = JSON.stringify(session);
  if (Platform.OS === "web" && typeof window !== "undefined" && window.localStorage) {
    window.localStorage.setItem(SESSION_KEY, raw);
    return;
  }
  const db = await getDb();
  await db.runAsync(
    "INSERT OR REPLACE INTO session_kv (key, value) VALUES (?, ?);",
    [SESSION_KEY, raw]
  );
}

export async function loadSession(): Promise<PersistedSession | null> {
  try {
    let raw: string | null = null;
    if (Platform.OS === "web" && typeof window !== "undefined" && window.localStorage) {
      raw = window.localStorage.getItem(SESSION_KEY);
    } else {
      const db = await getDb();
      const row = await db.getFirstAsync<{ value: string }>(
        "SELECT value FROM session_kv WHERE key = ?;",
        [SESSION_KEY]
      );
      raw = row?.value ?? null;
    }
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PersistedSession;
    if (!parsed?.accessToken || !parsed?.user?.id || !parsed?.user?.role) return null;
    return parsed;
  } catch {
    return null;
  }
}

export async function clearSession(): Promise<void> {
  if (Platform.OS === "web" && typeof window !== "undefined" && window.localStorage) {
    window.localStorage.removeItem(SESSION_KEY);
    return;
  }
  try {
    const db = await getDb();
    await db.runAsync("DELETE FROM session_kv WHERE key = ?;", [SESSION_KEY]);
  } catch {
    // ignore cleanup failure
  }
}
