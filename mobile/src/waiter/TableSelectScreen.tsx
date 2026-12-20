import React, { useState, useEffect } from "react";
import { View, Text, StyleSheet, FlatList, TouchableOpacity, RefreshControl } from "react-native";
import { api } from "../services/api";
import { showAppAlert } from "../services/notify";
import { mobileSocket } from "../services/socket";
import { TableItem } from "../types";

interface Props {
  onSelectDestination: (destination: { type: "table"; id: string; label: string }) => void;
}

export const TableSelectScreen: React.FC<Props> = ({ onSelectDestination }) => {
  const [tables, setTables] = useState<TableItem[]>([]);
  const [refreshing, setRefreshing] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");

  const fetchData = async () => {
    setRefreshing(true);
    setErrorMsg("");
    try {
      const tablesRes = await api.get("/tables/");
      setTables(Array.isArray(tablesRes.data) ? tablesRes.data : []);
    } catch (err: any) {
      const msg = err?.response?.data?.detail || err?.message || "Failed to load floor data";
      const safeMsg = typeof msg === "string" ? msg : "Failed to load floor data";
      setErrorMsg(safeMsg);
      showAppAlert("Network Error", safeMsg);
    } finally {
      setRefreshing(false);
    }
  };

  useEffect(() => {
    fetchData();

    mobileSocket.on("BILL_REQUESTED", fetchData);
    mobileSocket.on("INVOICE_GENERATED", fetchData);
    mobileSocket.on("ORDER_CREATED", fetchData);
    mobileSocket.on("ORDER_STATUS_CHANGED", fetchData);

    return () => {
      mobileSocket.off("BILL_REQUESTED", fetchData);
      mobileSocket.off("INVOICE_GENERATED", fetchData);
      mobileSocket.off("ORDER_CREATED", fetchData);
      mobileSocket.off("ORDER_STATUS_CHANGED", fetchData);
    };
  }, []);

  const getTableCardStyle = (status: TableItem["status"]) => {
    switch (status) {
      case "available":
        return styles.cardAvailable;
      case "occupied":
        return styles.cardOccupied;
      case "reserved":
        return styles.cardReserved;
      default:
        return styles.cardWaiting;
    }
  };

  return (
    <View style={styles.container}>
      <View style={styles.sectionHeader}>
        <Text style={styles.sectionTitle}>🪑 Tables ({tables.length})</Text>
      </View>

      {!!errorMsg && (
        <View style={styles.errorBanner}>
          <Text style={styles.errorBannerText}>{errorMsg}</Text>
          <TouchableOpacity onPress={fetchData}>
            <Text style={styles.retryText}>Retry</Text>
          </TouchableOpacity>
        </View>
      )}

      <FlatList
        key="tables-grid"
        data={tables}
        keyExtractor={(item) => item.id}
        numColumns={2}
        contentContainerStyle={styles.listContent}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={fetchData} />}
        ListEmptyComponent={
          !refreshing ? (
            <Text style={styles.emptyText}>No restaurant tables found.</Text>
          ) : null
        }
        renderItem={({ item }) => (
          <TouchableOpacity
            style={[styles.card, getTableCardStyle(item.status)]}
            onPress={() => onSelectDestination({ type: "table", id: item.id, label: `Table ${item.table_number}` })}
          >
            <Text style={styles.cardTitle}>{item.table_number}</Text>
            <Text style={styles.cardSubtitle}>
              {item.category} · {item.seating_capacity} Seats
            </Text>
            <View style={styles.statusBadge}>
              <Text style={styles.statusText}>{(item.status || "unknown").replace("_", " ").toUpperCase()}</Text>
            </View>
          </TouchableOpacity>
        )}
      />
    </View>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#F5F7FA" },
  sectionHeader: { paddingHorizontal: 14, paddingVertical: 12, backgroundColor: "#FFFFFF", borderBottomWidth: 1, borderColor: "#E2E8F0" },
  sectionTitle: { fontSize: 15, fontWeight: "700", color: "#172B4D" },
  listContent: { padding: 12 },
  card: {
    flex: 1,
    margin: 6,
    padding: 16,
    borderRadius: 12,
    backgroundColor: "#FFFFFF",
    borderWidth: 2,
    minHeight: 110,
    justifyContent: "space-between",
    shadowColor: "#000",
    shadowOpacity: 0.05,
    shadowOffset: { width: 0, height: 2 },
    shadowRadius: 4,
    elevation: 2,
  },
  cardAvailable: { borderColor: "#22C55E" },
  cardOccupied: { borderColor: "#EF4444", backgroundColor: "#FFF8F8" },
  cardReserved: { borderColor: "#2563EB", backgroundColor: "#EFF6FF" },
  cardWaiting: { borderColor: "#F59E0B", backgroundColor: "#FFFDF5" },
  cardTitle: { fontSize: 18, fontWeight: "700", color: "#172B4D" },
  cardSubtitle: { fontSize: 12, color: "#627D98", marginTop: 4 },
  statusBadge: { alignSelf: "flex-start", paddingHorizontal: 6, paddingVertical: 2, borderRadius: 4, backgroundColor: "rgba(0,0,0,0.06)", marginTop: 8 },
  statusText: { fontSize: 10, fontWeight: "700", color: "#334E68" },
  errorBanner: { marginHorizontal: 12, marginTop: 12, padding: 12, borderRadius: 8, backgroundColor: "#FEF2F2", borderWidth: 1, borderColor: "#FECACA", flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  errorBannerText: { color: "#DC2626", fontSize: 12, fontWeight: "600", flex: 1, marginRight: 10 },
  retryText: { color: "#172B4D", fontSize: 12, fontWeight: "700", textDecorationLine: "underline" },
  emptyText: { textAlign: "center", color: "#627D98", marginTop: 40, fontSize: 14 },
});
