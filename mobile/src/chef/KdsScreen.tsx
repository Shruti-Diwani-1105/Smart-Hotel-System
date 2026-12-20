import React, { useState, useEffect } from "react";
import { View, Text, StyleSheet, FlatList, TouchableOpacity, RefreshControl } from "react-native";
import { api } from "../services/api";
import { showAppAlert } from "../services/notify";
import { mobileSocket } from "../services/socket";
import { KitchenTicket } from "../types";

export const KdsScreen: React.FC = () => {
  const [tickets, setTickets] = useState<KitchenTicket[]>([]);
  const [selectedStation, setSelectedStation] = useState<string>("ALL");
  const [refreshing, setRefreshing] = useState(false);

  const fetchTickets = async () => {
    setRefreshing(true);
    try {
      const res = await api.get("/kitchen/orders");
      setTickets(Array.isArray(res.data) ? res.data : []);
    } catch (err: any) {
      // offline silent
    } finally {
      setRefreshing(false);
    }
  };

  useEffect(() => {
    fetchTickets();

    const handleNewOrder = () => {
      fetchTickets();
    };

    mobileSocket.on("NEW_KITCHEN_ORDER", handleNewOrder);
    mobileSocket.on("KITCHEN_ITEM_UPDATED", fetchTickets);

    return () => {
      mobileSocket.off("NEW_KITCHEN_ORDER", handleNewOrder);
      mobileSocket.off("KITCHEN_ITEM_UPDATED", fetchTickets);
    };
  }, []);

  const updateItemStatus = async (kitchenItemId: string, status: "accepted" | "preparing" | "ready") => {
    try {
      await api.patch(`/kitchen/items/${kitchenItemId}/status?status=${status}`);
      fetchTickets();
    } catch (err: any) {
      showAppAlert("Error", err.message);
    }
  };

  const stations = ["ALL", "Main Kitchen", "Beverage Counter", "Bakery", "Dessert Counter"];

  const filteredTickets = selectedStation === "ALL"
    ? tickets
    : tickets.filter((t) => t.station_name === selectedStation);

  return (
    <View style={styles.container}>
      {/* Station Selector */}
      <View style={{ height: 48, backgroundColor: "#172B4D" }}>
        <FlatList
          horizontal
          showsHorizontalScrollIndicator={false}
          data={stations}
          keyExtractor={(s) => s}
          contentContainerStyle={{ paddingHorizontal: 10, alignItems: "center" }}
          renderItem={({ item }) => (
            <TouchableOpacity
              style={[styles.pill, selectedStation === item && styles.pillActive]}
              onPress={() => setSelectedStation(item)}
            >
              <Text style={[styles.pillText, selectedStation === item && styles.pillTextActive]}>
                {item}
              </Text>
            </TouchableOpacity>
          )}
        />
      </View>

      {/* Tickets List */}
      <FlatList
        data={filteredTickets}
        keyExtractor={(item) => item.kitchen_item_id}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={fetchTickets} />}
        contentContainerStyle={{ padding: 12 }}
        ListEmptyComponent={
          <View style={{ alignItems: "center", marginTop: 50 }}>
            <Text style={{ fontSize: 16, color: "#627D98" }}>All kitchen tickets cleared! No pending dishes.</Text>
          </View>
        }
        renderItem={({ item }) => {
          const itemNote = item.cooking_notes?.trim();
          const orderNote = item.special_instructions?.trim();
          const showOrderNote = Boolean(orderNote && orderNote !== itemNote);

          return (
            <View style={[styles.ticketCard, item.status === "preparing" && styles.ticketPreparing]}>
              <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
                <Text style={styles.orderNum}>#{item.order_number}</Text>
                <Text style={styles.destText}>
                  {item.table_number ? `Table ${item.table_number}` : (item.room_number ? `Room ${item.room_number}` : "Takeaway")}
                </Text>
              </View>

              <View style={{ marginVertical: 10 }}>
                <Text style={styles.dishName}>{item.food_item_name}</Text>
                <Text style={styles.dishQty}>Quantity: x{item.quantity}</Text>
                {!!itemNote && (
                  <Text style={styles.notesText}>⚠️ Cooking Note: {itemNote}</Text>
                )}
                {showOrderNote && (
                  <Text style={styles.notesText}>
                    ⚠️ {itemNote ? "Order Note" : "Cooking Note"}: {orderNote}
                  </Text>
                )}
              </View>

              <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
                <Text style={{ fontSize: 11, color: "#627D98" }}>Station: {item.station_name}</Text>
                <View style={styles.btnRow}>
                  {item.status === "new" && (
                    <TouchableOpacity style={styles.acceptBtn} onPress={() => updateItemStatus(item.kitchen_item_id, "accepted")}>
                      <Text style={styles.btnText}>Accept</Text>
                    </TouchableOpacity>
                  )}
                  {item.status === "accepted" && (
                    <TouchableOpacity style={styles.prepBtn} onPress={() => updateItemStatus(item.kitchen_item_id, "preparing")}>
                      <Text style={styles.btnText}>Start Prep</Text>
                    </TouchableOpacity>
                  )}
                  {item.status === "preparing" && (
                    <TouchableOpacity style={styles.readyBtn} onPress={() => updateItemStatus(item.kitchen_item_id, "ready")}>
                      <Text style={styles.btnText}>Mark Ready</Text>
                    </TouchableOpacity>
                  )}
                </View>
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
  pill: { paddingHorizontal: 14, paddingVertical: 6, borderRadius: 20, backgroundColor: "rgba(255,255,255,0.15)", marginRight: 8 },
  pillActive: { backgroundColor: "#D6A85F" },
  pillText: { fontSize: 12, fontWeight: "600", color: "#D9E2EC" },
  pillTextActive: { color: "#172B4D", fontWeight: "700" },
  ticketCard: { backgroundColor: "#FFFFFF", padding: 16, borderRadius: 12, marginBottom: 12, borderWidth: 2, borderColor: "#E2E8F0" },
  ticketPreparing: { borderColor: "#D97706", backgroundColor: "#FFFDF7" },
  orderNum: { fontSize: 16, fontWeight: "700", color: "#172B4D" },
  destText: { fontSize: 14, fontWeight: "700", color: "#D6A85F" },
  dishName: { fontSize: 18, fontWeight: "700", color: "#102A43" },
  dishQty: { fontSize: 14, fontWeight: "700", color: "#243B53", marginTop: 2 },
  notesText: { fontSize: 13, color: "#DC2626", fontWeight: "600", marginTop: 4 },
  btnRow: { flexDirection: "row", gap: 8 },
  acceptBtn: { backgroundColor: "#2563EB", paddingVertical: 8, paddingHorizontal: 16, borderRadius: 8 },
  prepBtn: { backgroundColor: "#D97706", paddingVertical: 8, paddingHorizontal: 16, borderRadius: 8 },
  readyBtn: { backgroundColor: "#16A34A", paddingVertical: 8, paddingHorizontal: 16, borderRadius: 8 },
  btnText: { color: "#FFFFFF", fontWeight: "700", fontSize: 13 },
});
