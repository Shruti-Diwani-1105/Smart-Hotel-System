import React, { useState, useEffect, Component, ErrorInfo, ReactNode } from "react";
import { StyleSheet, View, Text, TouchableOpacity, SafeAreaView, StatusBar, ActivityIndicator } from "react-native";
import { setServerHost, setAuthToken, clearAuthToken, api, cleanHostAndPort, DEFAULT_SERVER_HOST } from "./src/services/api";
import { showAppAlert } from "./src/services/notify";
import { mobileSocket } from "./src/services/socket";
import { flushOfflineQueue, initOfflineQueue, subscribeOfflineQueue } from "./src/services/syncQueue";
import { saveSession, loadSession, clearSession } from "./src/services/sessionStorage";
import { AuthScreen } from "./src/auth/AuthScreen";
import { TableSelectScreen } from "./src/waiter/TableSelectScreen";
import { MenuOrderScreen } from "./src/waiter/MenuOrderScreen";
import { WaiterOrdersScreen } from "./src/waiter/WaiterOrdersScreen";
import { KdsScreen } from "./src/chef/KdsScreen";
import { UserProfile } from "./src/types";

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

class AppErrorBoundary extends Component<{ children: ReactNode; onReset: () => void }, ErrorBoundaryState> {
  state: ErrorBoundaryState = { hasError: false, message: "" };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { hasError: true, message: error?.message || "Unexpected rendering error." };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("Staff App ErrorBoundary caught error:", error, info);
  }

  handleRecover = async () => {
    mobileSocket.disconnect();
    clearAuthToken();
    await clearSession();
    this.setState({ hasError: false, message: "" });
    this.props.onReset();
  };

  render() {
    if (this.state.hasError) {
      return (
        <SafeAreaView style={styles.errorContainer}>
          <View style={styles.errorCard}>
            <Text style={styles.errorTitle}>Something went wrong</Text>
            <Text style={styles.errorMessage}>{this.state.message}</Text>
            <TouchableOpacity style={styles.errorResetBtn} onPress={this.handleRecover}>
              <Text style={styles.errorResetText}>Reset Session & Return to Login</Text>
            </TouchableOpacity>
          </View>
        </SafeAreaView>
      );
    }
    return this.props.children;
  }
}

function StaffAppShell() {
  const [currentUser, setCurrentUser] = useState<UserProfile | null>(null);
  const [hydrating, setHydrating] = useState(true);
  const [serverIp, setServerIp] = useState(DEFAULT_SERVER_HOST);
  const [offlineCount, setOfflineCount] = useState(0);

  // Waiter Navigation State
  const [waiterTab, setWaiterTab] = useState<"tables" | "menu" | "orders">("tables");
  const [selectedDestination, setSelectedDestination] = useState<{ type: "table" | "room"; id: string; label: string } | null>(null);
  const [readyBanner, setReadyBanner] = useState<{ title: string; message: string } | null>(null);
  const [readyOrdersCount, setReadyOrdersCount] = useState(0);

  useEffect(() => {
    const unsubscribe = subscribeOfflineQueue(setOfflineCount);
    initOfflineQueue();
    return unsubscribe;
  }, []);

  useEffect(() => {
    let mounted = true;
    (async () => {
      const saved = await loadSession();
      if (!mounted) return;
      if (saved) {
        const parsed = cleanHostAndPort(saved.serverIp || DEFAULT_SERVER_HOST, 8000);
        setServerIp(saved.serverIp || DEFAULT_SERVER_HOST);
        setServerHost(parsed.host, parsed.port);
        setAuthToken(saved.accessToken);
        setCurrentUser(saved.user);
        mobileSocket.connect(`${parsed.host}:${parsed.port}`, saved.accessToken);

        // Silently verify/refresh session if server is reachable; keep logged in on network errors
        try {
          const meRes = await api.get("/auth/me");
          if (mounted) {
            const refreshedUser: UserProfile = {
              id: meRes.data.id,
              username: meRes.data.username,
              email: meRes.data.email,
              full_name: meRes.data.full_name,
              role: meRes.data.role,
            };
            setCurrentUser(refreshedUser);
            await saveSession({ ...saved, user: refreshedUser });
          }
        } catch (err: any) {
          const status = err?.response?.status;
          if (status === 401 && saved.refreshToken) {
            try {
              const refreshRes = await api.post("/auth/refresh", { refresh_token: saved.refreshToken });
              if (mounted) {
                const updatedUser: UserProfile = {
                  id: refreshRes.data.user_id,
                  username: refreshRes.data.username,
                  email: saved.user.email || `${refreshRes.data.username}@gmail.com`,
                  full_name: refreshRes.data.full_name,
                  role: refreshRes.data.role,
                };
                setAuthToken(refreshRes.data.access_token);
                setCurrentUser(updatedUser);
                mobileSocket.connect(`${parsed.host}:${parsed.port}`, refreshRes.data.access_token);
                await saveSession({
                  user: updatedUser,
                  accessToken: refreshRes.data.access_token,
                  refreshToken: refreshRes.data.refresh_token,
                  serverIp: saved.serverIp,
                });
              }
            } catch (refreshErr: any) {
              const refreshStatus = refreshErr?.response?.status;
              if (mounted && (refreshStatus === 401 || refreshStatus === 403)) {
                mobileSocket.disconnect();
                clearAuthToken();
                await clearSession();
                setCurrentUser(null);
              }
            }
          } else if (status === 401 || status === 403) {
            if (mounted) {
              mobileSocket.disconnect();
              clearAuthToken();
              await clearSession();
              setCurrentUser(null);
            }
          }
        }
      }
      if (mounted) {
        setHydrating(false);
      }
    })();

    return () => {
      mounted = false;
    };
  }, []);

  useEffect(() => {
    if (!currentUser || currentUser.role === "chef") {
      setReadyBanner(null);
      setReadyOrdersCount(0);
      return;
    }

    const refreshReadyCount = async () => {
      try {
        const res = await api.get("/orders/");
        const list = Array.isArray(res.data) ? res.data : [];
        const count = list.filter((ord: any) => {
          if (ord.status === "served" || ord.status === "completed" || ord.status === "cancelled") {
            return false;
          }
          return ord.status === "ready" || (ord.items || []).some((it: any) => it.item_status === "ready");
        }).length;
        setReadyOrdersCount(count);
      } catch {
        // offline silent
      }
    };

    const handleDishOrOrderReady = (data: any) => {
      const dest = data?.table_number
        ? `Table ${data.table_number}`
        : (data?.room_number ? `Room ${data.room_number}` : "Takeaway");
      const dishLabel = data?.food_item_name
        ? `${data.food_item_name}${data?.quantity ? ` (x${data.quantity})` : ""}`
        : `Order #${data?.order_number || ""}`;
      const msg = `${dishLabel} for ${dest}${data?.order_number ? ` (#${data.order_number})` : ""} — Dish is ready!`;
      setReadyBanner({ title: "Dish is Ready!", message: msg });
      showAppAlert("🔔 Dish is Ready!", msg);
      refreshReadyCount();
    };

    refreshReadyCount();
    mobileSocket.on("DISH_READY", handleDishOrOrderReady);
    mobileSocket.on("ORDER_READY", handleDishOrOrderReady);
    mobileSocket.on("KITCHEN_ITEM_UPDATED", refreshReadyCount);
    mobileSocket.on("ORDER_STATUS_CHANGED", refreshReadyCount);
    mobileSocket.on("INVOICE_GENERATED", refreshReadyCount);

    return () => {
      mobileSocket.off("DISH_READY", handleDishOrOrderReady);
      mobileSocket.off("ORDER_READY", handleDishOrOrderReady);
      mobileSocket.off("KITCHEN_ITEM_UPDATED", refreshReadyCount);
      mobileSocket.off("ORDER_STATUS_CHANGED", refreshReadyCount);
      mobileSocket.off("INVOICE_GENERATED", refreshReadyCount);
    };
  }, [currentUser]);

  const handleLogout = async () => {
    mobileSocket.disconnect();
    clearAuthToken();
    await clearSession();
    setCurrentUser(null);
    setSelectedDestination(null);
    setReadyBanner(null);
    setReadyOrdersCount(0);
    setWaiterTab("tables");
  };

  const handleSyncOfflineQueue = async () => {
    try {
      const result = await flushOfflineQueue("mobile-handheld");
      const synced = result?.synced_count ?? 0;
      const skipped = result?.skipped_duplicate_count ?? 0;
      showAppAlert(
        "Sync Complete",
        `Submitted ${synced} queued order${synced === 1 ? "" : "s"}${skipped ? ` (${skipped} duplicate skipped)` : ""}.`
      );
    } catch (err: any) {
      showAppAlert("Sync Failed", "Server is still unreachable over local Wi-Fi.");
    }
  };

  if (hydrating) {
    return (
      <SafeAreaView style={styles.hydratingContainer}>
        <StatusBar barStyle="light-content" />
        <ActivityIndicator size="large" color="#D6A85F" />
      </SafeAreaView>
    );
  }

  // If not logged in, show Login / Register Screen
  if (!currentUser) {
    return (
      <AuthScreen
        serverIp={serverIp}
        onChangeServerIp={setServerIp}
        onAuthSuccess={async ({ user, accessToken, refreshToken }) => {
          setCurrentUser(user);
          try {
            await saveSession({
              user,
              accessToken,
              refreshToken,
              serverIp,
            });
          } catch {
            // ignore storage errors on web/private browsing
          }
        }}
      />
    );
  }

  // Logged-in Staff Shell
  return (
    <SafeAreaView style={styles.appContainer}>
      <StatusBar barStyle="dark-content" />
      {/* Top Staff App Header */}
      <View style={styles.header}>
        <View>
          <Text style={styles.headerTitle}>{currentUser.full_name || currentUser.username || "Staff Member"}</Text>
          <Text style={styles.headerRole}>
            {(currentUser.role || "waiter").toUpperCase()} TERMINAL · IP: {serverIp}
          </Text>
        </View>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
          {offlineCount > 0 && (
            <TouchableOpacity style={styles.syncBtn} onPress={handleSyncOfflineQueue}>
              <Text style={{ color: "#FFF", fontSize: 11, fontWeight: "700" }}>
                Sync ({offlineCount})
              </Text>
            </TouchableOpacity>
          )}
          <TouchableOpacity style={styles.logoutBtn} onPress={handleLogout}>
            <Text style={{ color: "#DC2626", fontWeight: "700", fontSize: 13 }}>Logout</Text>
          </TouchableOpacity>
        </View>
      </View>

      {/* Role-Specific View */}
      {currentUser.role === "chef" ? (
        <KdsScreen />
      ) : (
        <View style={{ flex: 1 }}>
          {readyBanner && (
            <View style={styles.readyAlertBanner}>
              <View style={{ flex: 1, marginRight: 8 }}>
                <Text style={styles.readyAlertTitle}>🔔 {readyBanner.title}</Text>
                <Text style={styles.readyAlertMsg}>{readyBanner.message}</Text>
              </View>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                <TouchableOpacity
                  style={styles.readyAlertBtn}
                  onPress={() => {
                    setWaiterTab("orders");
                    setReadyBanner(null);
                  }}
                >
                  <Text style={styles.readyAlertBtnText}>View</Text>
                </TouchableOpacity>
                <TouchableOpacity onPress={() => setReadyBanner(null)}>
                  <Text style={styles.readyAlertDismiss}>✕</Text>
                </TouchableOpacity>
              </View>
            </View>
          )}

          {waiterTab === "tables" && (
            <TableSelectScreen
              onSelectDestination={(dest) => {
                setSelectedDestination(dest);
                setWaiterTab("menu");
              }}
            />
          )}

          {waiterTab === "menu" && selectedDestination && (
            <MenuOrderScreen
              destination={selectedDestination}
              onOrderSubmitted={() => setWaiterTab("orders")}
              onCancel={() => setWaiterTab("tables")}
            />
          )}

          {waiterTab === "orders" && <WaiterOrdersScreen />}

          {/* Waiter Bottom Tab Navigation */}
          <View style={styles.bottomNav}>
            <TouchableOpacity
              style={[styles.bottomNavItem, waiterTab === "tables" && styles.bottomNavItemActive]}
              onPress={() => setWaiterTab("tables")}
            >
              <Text style={[styles.bottomNavText, waiterTab === "tables" && styles.bottomNavTextActive]}>
                🪑 Tables
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.bottomNavItem, waiterTab === "orders" && styles.bottomNavItemActive]}
              onPress={() => setWaiterTab("orders")}
            >
              <Text style={[styles.bottomNavText, waiterTab === "orders" && styles.bottomNavTextActive]}>
                📋 Active Orders{readyOrdersCount > 0 ? ` (${readyOrdersCount} Ready)` : ""}
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      )}
    </SafeAreaView>
  );
}

export default function App() {
  const [resetKey, setResetKey] = useState(0);
  return (
    <AppErrorBoundary onReset={() => setResetKey((k) => k + 1)}>
      <StaffAppShell key={resetKey} />
    </AppErrorBoundary>
  );
}

const styles = StyleSheet.create({
  hydratingContainer: { flex: 1, backgroundColor: "#10213D", justifyContent: "center", alignItems: "center" },
  errorContainer: { flex: 1, backgroundColor: "#10213D", justifyContent: "center", alignItems: "center", padding: 20 },
  errorCard: { width: "100%", maxWidth: 420, backgroundColor: "#FFFFFF", borderRadius: 14, padding: 24 },
  errorTitle: { fontSize: 18, fontWeight: "700", color: "#172B4D", marginBottom: 8 },
  errorMessage: { fontSize: 13, color: "#DC2626", marginBottom: 18 },
  errorResetBtn: { backgroundColor: "#172B4D", borderRadius: 8, paddingVertical: 12, alignItems: "center" },
  errorResetText: { color: "#FFFFFF", fontSize: 14, fontWeight: "700" },
  appContainer: { flex: 1, backgroundColor: "#F5F7FA" },
  header: { height: 60, backgroundColor: "#FFF", borderBottomWidth: 1, borderColor: "#E2E8F0", paddingHorizontal: 16, flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  headerTitle: { fontSize: 15, fontWeight: "700", color: "#172B4D" },
  headerRole: { fontSize: 10, color: "#D6A85F", fontWeight: "700" },
  syncBtn: { backgroundColor: "#D97706", paddingHorizontal: 10, paddingVertical: 5, borderRadius: 6 },
  logoutBtn: { padding: 6 },
  bottomNav: { height: 56, backgroundColor: "#FFF", borderTopWidth: 1, borderColor: "#E2E8F0", flexDirection: "row" },
  bottomNavItem: { flex: 1, alignItems: "center", justifyContent: "center" },
  bottomNavItemActive: { borderTopWidth: 2, borderColor: "#172B4D" },
  bottomNavText: { fontSize: 12, fontWeight: "600", color: "#627D98" },
  bottomNavTextActive: { color: "#172B4D", fontWeight: "700" },
  readyAlertBanner: {
    backgroundColor: "#DCFCE7",
    borderBottomWidth: 1,
    borderColor: "#16A34A",
    paddingHorizontal: 14,
    paddingVertical: 10,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  readyAlertTitle: { fontSize: 13, fontWeight: "800", color: "#15803D" },
  readyAlertMsg: { fontSize: 12, fontWeight: "600", color: "#166534", marginTop: 2 },
  readyAlertBtn: { backgroundColor: "#16A34A", paddingHorizontal: 10, paddingVertical: 6, borderRadius: 6 },
  readyAlertBtnText: { color: "#FFFFFF", fontSize: 12, fontWeight: "700" },
  readyAlertDismiss: { color: "#15803D", fontSize: 16, fontWeight: "700", paddingHorizontal: 4 },
});
