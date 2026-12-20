import React, { useState, useEffect } from "react";
import { View, Text, StyleSheet, FlatList, TouchableOpacity, RefreshControl } from "react-native";
import { api, extractApiErrorMessage } from "../services/api";
import { showAppAlert } from "../services/notify";
import { mobileSocket } from "../services/socket";

const formatDestination = (tableNumber?: string | null, roomNumber?: string | null) => {
  if (tableNumber) return `Table ${tableNumber}`;
  if (roomNumber) return `Room ${roomNumber}`;
  return "Takeaway";
};

export const WaiterOrdersScreen: React.FC = () => {
  const [orders, setOrders] = useState<any[]>([]);
  const [refreshing, setRefreshing] = useState(false);

  const fetchOrders = async () => {
    setRefreshing(true);
    try {
      const res = await api.get("/orders/");
      setOrders(Array.isArray(res.data) ? res.data : []);
    } catch (err: any) {
      // offline silent
    } finally {
      setRefreshing(false);
    }
  };

  useEffect(() => {
    fetchOrders();

    mobileSocket.on("ORDER_READY", fetchOrders);
    mobileSocket.on("DISH_READY", fetchOrders);
    mobileSocket.on("KITCHEN_ITEM_UPDATED", fetchOrders);
    mobileSocket.on("ORDER_CREATED", fetchOrders);
    mobileSocket.on("ORDER_STATUS_CHANGED", fetchOrders);
    mobileSocket.on("BILL_REQUESTED", fetchOrders);
    mobileSocket.on("INVOICE_GENERATED", fetchOrders);

    return () => {
      mobileSocket.off("ORDER_READY", fetchOrders);
      mobileSocket.off("DISH_READY", fetchOrders);
      mobileSocket.off("KITCHEN_ITEM_UPDATED", fetchOrders);
      mobileSocket.off("ORDER_CREATED", fetchOrders);
      mobileSocket.off("ORDER_STATUS_CHANGED", fetchOrders);
      mobileSocket.off("BILL_REQUESTED", fetchOrders);
      mobileSocket.off("INVOICE_GENERATED", fetchOrders);
    };
  }, []);

  const handleMarkServed = async (orderId: string) => {
    try {
      await api.patch(`/orders/${orderId}/status?status=served`);
      showAppAlert("Success", "Order marked as served.");
      fetchOrders();
    } catch (err: any) {
      showAppAlert("Error", extractApiErrorMessage(err, "server", 8000, "Could not update order status."));
    }
  };

  const handleRequestBill = async (orderId: string) => {
    try {
      await api.post(`/orders/${orderId}/bill-request`);
      showAppAlert("Bill Transferred", "Bill request has been transferred to the Cashier terminal.");
      fetchOrders();
    } catch (err: any) {
      showAppAlert("Error", extractApiErrorMessage(err, "server", 8000, "Could not request bill."));
    }
  };

  return (
    <View style={styles.container}>
      <FlatList
        data={orders}
        keyExtractor={(item) => item.id}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={fetchOrders} />}
        contentContainerStyle={{ padding: 12 }}
        ListEmptyComponent={
          !refreshing ? (
            <Text style={{ textAlign: "center", color: "#627D98", marginTop: 40 }}>
              No active orders found.
            </Text>
          ) : null
        }
        renderItem={({ item }) => {
          const readyDishes = (item.items || []).filter((it: any) => it.item_status === "ready");
          const showReadyBanner =
            (item.status === "ready" || readyDishes.length > 0) &&
            item.status !== "served" &&
            item.status !== "completed" &&
            item.status !== "cancelled";

          return (
            <View style={[styles.orderCard, showReadyBanner && styles.orderCardReady]}>
              <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
                <Text style={styles.orderTitle}>#{item.order_number}</Text>
                <View style={[styles.badge, item.status === "ready" ? styles.badgeReady : (item.status === "preparing" ? styles.badgePreparing : styles.badgeDefault)]}>
                  <Text style={[styles.badgeText, item.status === "ready" ? styles.badgeTextReady : (item.status === "preparing" ? styles.badgeTextPreparing : styles.badgeTextDefault)]}>
                    {item.status === "ready" ? "DISH IS READY" : (item.status || "new").toUpperCase()}
                  </Text>
                </View>
              </View>

              <Text style={styles.destination}>
                Destination: {formatDestination(item.table_number, item.room_number)} · ₹{((item.total_paise || 0) / 100).toFixed(2)}
              </Text>

              {showReadyBanner && (
                <View style={styles.dishReadyBanner}>
                  <Text style={styles.dishReadyBannerText}>
                    🔔 {item.status === "ready" ? "Dish is ready to serve!" : `${readyDishes.length} dish is ready to serve!`}
                  </Text>
                </View>
              )}

              {item.bill_requested && item.status !== "completed" && item.status !== "cancelled" && (
                <View style={styles.billTransferredBanner}>
                  <Text style={styles.billTransferredText}>✓ Bill Transferred to Cashier</Text>
                </View>
              )}

              <View style={{ marginVertical: 8, gap: 4 }}>
                {(item.items || []).map((it: any) => (
                  <View key={it.id} style={styles.dishRow}>
                    <Text style={{ fontSize: 13, color: "#334E68", flex: 1 }}>
                      • {it.item_name} x{it.quantity}
                    </Text>
                    {it.item_status === "ready" ? (
                      <View style={styles.itemReadyPill}>
                        <Text style={styles.itemReadyPillText}>✓ Dish is ready</Text>
                      </View>
                    ) : (
                      <Text style={styles.itemStatusLabel}>
                        {(it.item_status || "new").toUpperCase()}
                      </Text>
                    )}
                  </View>
                ))}
              </View>

              <View style={styles.actionRow}>
                {item.status === "ready" && (
                  <TouchableOpacity style={styles.servedBtn} onPress={() => handleMarkServed(item.id)}>
                    <Text style={{ color: "#FFF", fontWeight: "700" }}>Mark Served</Text>
                  </TouchableOpacity>
                )}
                {item.order_type !== "room_service" && item.status !== "completed" && item.status !== "cancelled" && (
                  item.bill_requested ? (
                    <View style={styles.billSentBtn}>
                      <Text style={{ color: "#B45309", fontWeight: "700" }}>Sent to Cashier</Text>
                    </View>
                  ) : (
                    <TouchableOpacity style={styles.billBtn} onPress={() => handleRequestBill(item.id)}>
                      <Text style={{ color: "#172B4D", fontWeight: "700" }}>Request Bill</Text>
                    </TouchableOpacity>
                  )
                )}
              </View>
            </View>
          );
        }}
      />
    </View>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#F5F7FA" },
  orderCard: { backgroundColor: "#FFFFFF", padding: 16, borderRadius: 12, marginBottom: 12, borderWidth: 1, borderColor: "#E2E8F0" },
  orderCardReady: { borderColor: "#16A34A", borderWidth: 2, backgroundColor: "#F0FDF4" },
  orderTitle: { fontSize: 16, fontWeight: "700", color: "#172B4D" },
  destination: { fontSize: 14, fontWeight: "600", color: "#D6A85F", marginTop: 4 },
  dishReadyBanner: { marginTop: 8, backgroundColor: "#DCFCE7", borderRadius: 6, paddingHorizontal: 10, paddingVertical: 6, borderWidth: 1, borderColor: "#86EFAC" },
  dishReadyBannerText: { fontSize: 12, fontWeight: "800", color: "#15803D" },
  dishRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  itemReadyPill: { backgroundColor: "#DCFCE7", paddingHorizontal: 8, paddingVertical: 2, borderRadius: 6 },
  itemReadyPillText: { fontSize: 11, fontWeight: "700", color: "#15803D" },
  itemStatusLabel: { fontSize: 10, fontWeight: "700", color: "#627D98" },
  badge: { paddingHorizontal: 8, paddingVertical: 4, borderRadius: 6 },
  badgeDefault: { backgroundColor: "#E2E8F0" },
  badgePreparing: { backgroundColor: "#FEF3C7" },
  badgeReady: { backgroundColor: "#DCFCE7" },
  badgeText: { fontSize: 11, fontWeight: "700" },
  badgeTextDefault: { color: "#334E68" },
  badgeTextPreparing: { color: "#B45309" },
  badgeTextReady: { color: "#15803D" },
  actionRow: { flexDirection: "row", gap: 10, marginTop: 10 },
  servedBtn: { backgroundColor: "#16A34A", paddingVertical: 8, paddingHorizontal: 16, borderRadius: 6 },
  billBtn: { backgroundColor: "#FEF3C7", paddingVertical: 8, paddingHorizontal: 16, borderRadius: 6 },
  billSentBtn: { backgroundColor: "#FFFBEB", borderWidth: 1, borderColor: "#F59E0B", paddingVertical: 8, paddingHorizontal: 16, borderRadius: 6 },
  billTransferredBanner: { marginTop: 6, alignSelf: "flex-start", backgroundColor: "#FEF3C7", paddingHorizontal: 8, paddingVertical: 4, borderRadius: 6 },
  billTransferredText: { fontSize: 11, fontWeight: "700", color: "#B45309" },
});
