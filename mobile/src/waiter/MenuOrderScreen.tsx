import React, { useState, useEffect } from "react";
import { View, Text, StyleSheet, FlatList, TouchableOpacity, TextInput, Modal } from "react-native";
import { api, extractApiErrorMessage } from "../services/api";
import { showAppAlert } from "../services/notify";
import { addToOfflineQueue } from "../services/syncQueue";
import { MenuItem, FoodCategory, CartItem } from "../types";

interface Props {
  destination: { type: "table" | "room"; id: string; label: string };
  onOrderSubmitted: () => void;
  onCancel: () => void;
}

export const MenuOrderScreen: React.FC<Props> = ({ destination, onOrderSubmitted, onCancel }) => {
  const [categories, setCategories] = useState<FoodCategory[]>([]);
  const [selectedCatId, setSelectedCatId] = useState<string>("");
  const [menuItems, setMenuItems] = useState<MenuItem[]>([]);
  const [cart, setCart] = useState<{ [id: string]: CartItem }>({});
  const [specialNotes, setSpecialNotes] = useState("");
  const [showCartModal, setShowCartModal] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    loadCategoriesAndMenu();
  }, []);

  const loadCategoriesAndMenu = async () => {
    try {
      const catRes = await api.get("/menu/categories");
      const cats = Array.isArray(catRes.data) ? catRes.data : [];
      setCategories(cats);
      if (cats.length > 0) {
        setSelectedCatId(cats[0].id);
      }
      const itemRes = await api.get("/menu/items?available_only=true");
      setMenuItems(Array.isArray(itemRes.data) ? itemRes.data : []);
    } catch (err: any) {
      showAppAlert("Error", "Failed to load menu items");
    }
  };

  const updateCartQty = (item: MenuItem, delta: number) => {
    setCart((prev) => {
      const existing = prev[item.id];
      const newQty = (existing ? existing.quantity : 0) + delta;
      if (newQty <= 0) {
        const copy = { ...prev };
        delete copy[item.id];
        return copy;
      }
      return {
        ...prev,
        [item.id]: {
          menuItem: item,
          quantity: newQty,
        },
      };
    });
  };

  const cartList = Object.values(cart);
  const totalPaise = cartList.reduce((sum, ci) => sum + ci.menuItem.base_price_paise * ci.quantity, 0);

  const handleSubmitOrder = async () => {
    if (cartList.length === 0) {
      showAppAlert("Empty Cart", "Please select at least one dish.");
      return;
    }

    setSubmitting(true);
    const orderPayload = {
      order_type: destination.type === "room" ? "room_service" : "dine_in",
      table_id: destination.type === "table" ? destination.id : undefined,
      room_booking_id: destination.type === "room" ? destination.id : undefined,
      special_instructions: specialNotes,
      idempotency_key: `mob-${Date.now()}-${Math.random().toString(36).substring(7)}`,
      items: cartList.map((ci) => ({
        menu_item_id: ci.menuItem.id,
        quantity: ci.quantity,
        cooking_notes: ci.cookingNotes,
      })),
    };

    try {
      await api.post("/orders/", orderPayload);
      showAppAlert("Success", "Order successfully transmitted to Kitchen and Cashier!");
      setShowCartModal(false);
      onOrderSubmitted();
    } catch (err: any) {
      const isNetworkFailure = !err?.response || err?.message === "Network Error" || err?.code === "ECONNABORTED";
      if (!isNetworkFailure) {
        showAppAlert(
          "Order Rejected",
          extractApiErrorMessage(err, "server", 8000, "Could not place order.")
        );
        return;
      }

      // Offline fallback: store in persistent local outbox queue
      await addToOfflineQueue({
        ...orderPayload,
        timestamp: new Date().toISOString(),
      });
      showAppAlert(
        "Saved Offline",
        "Network unreachable. Order stored safely in offline queue and will sync automatically once Wi-Fi reconnects!"
      );
      setShowCartModal(false);
      onOrderSubmitted();
    } finally {
      setSubmitting(false);
    }
  };

  const filteredItems = selectedCatId
    ? menuItems.filter((i) => i.category_id === selectedCatId)
    : menuItems;

  return (
    <View style={styles.container}>
      {/* Top Banner */}
      <View style={styles.banner}>
        <Text style={styles.bannerTitle}>Order for: {destination.label}</Text>
        <TouchableOpacity onPress={onCancel}>
          <Text style={{ color: "#DC2626", fontWeight: "700" }}>Change</Text>
        </TouchableOpacity>
      </View>

      {/* Category Pills */}
      <View style={{ height: 48, backgroundColor: "#FFFFFF" }}>
        <FlatList
          horizontal
          showsHorizontalScrollIndicator={false}
          data={categories}
          keyExtractor={(c) => c.id}
          contentContainerStyle={{ paddingHorizontal: 10, alignItems: "center" }}
          renderItem={({ item }) => (
            <TouchableOpacity
              style={[styles.catPill, selectedCatId === item.id && styles.catPillActive]}
              onPress={() => setSelectedCatId(item.id)}
            >
              <Text style={[styles.catPillText, selectedCatId === item.id && styles.catPillTextActive]}>
                {item.name}
              </Text>
            </TouchableOpacity>
          )}
        />
      </View>

      {/* Food Items List */}
      <FlatList
        data={filteredItems}
        keyExtractor={(item) => item.id}
        contentContainerStyle={{ padding: 12, paddingBottom: 100 }}
        renderItem={({ item }) => {
          const qty = cart[item.id]?.quantity || 0;
          return (
            <View style={styles.foodCard}>
              <View style={{ flex: 1 }}>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                  <Text style={[styles.vegBadge, { borderColor: item.is_veg ? "#16A34A" : "#DC2626" }]}>
                    {item.is_veg ? "🟢" : "🔴"}
                  </Text>
                  <Text style={styles.foodName}>{item.name}</Text>
                </View>
                <Text style={styles.foodDesc} numberOfLines={2}>{item.description}</Text>
                <Text style={styles.foodPrice}>₹{(item.base_price_paise / 100).toFixed(2)}</Text>
              </View>

              <View style={styles.qtyContainer}>
                {qty > 0 && (
                  <TouchableOpacity style={styles.qtyBtn} onPress={() => updateCartQty(item, -1)}>
                    <Text style={styles.qtyBtnText}>-</Text>
                  </TouchableOpacity>
                )}
                {qty > 0 && <Text style={styles.qtyText}>{qty}</Text>}
                <TouchableOpacity style={styles.qtyBtn} onPress={() => updateCartQty(item, 1)}>
                  <Text style={styles.qtyBtnText}>+</Text>
                </TouchableOpacity>
              </View>
            </View>
          );
        }}
      />

      {/* Floating Bottom Cart Bar */}
      {cartList.length > 0 && (
        <View style={styles.cartBar}>
          <View>
            <Text style={{ color: "#FFF", fontSize: 13 }}>{cartList.length} Dishes Selected</Text>
            <Text style={{ color: "#D6A85F", fontSize: 16, fontWeight: "700" }}>₹{(totalPaise / 100).toFixed(2)}</Text>
          </View>
          <TouchableOpacity style={styles.reviewBtn} onPress={() => setShowCartModal(true)}>
            <Text style={{ color: "#172B4D", fontWeight: "700" }}>Review & Submit</Text>
          </TouchableOpacity>
        </View>
      )}

      {/* Review Cart Modal */}
      <Modal visible={showCartModal} animationType="slide" transparent>
        <View style={styles.modalOverlay}>
          <View style={styles.modalContent}>
            <Text style={styles.modalTitle}>Confirm Order ({destination.label})</Text>

            <FlatList
              data={cartList}
              keyExtractor={(ci) => ci.menuItem.id}
              style={{ maxHeight: 250, marginVertical: 12 }}
              renderItem={({ item }) => (
                <View style={styles.cartRow}>
                  <Text style={{ flex: 1, fontSize: 14, fontWeight: "600", color: "#172B4D" }}>
                    {item.menuItem.name}
                  </Text>
                  <Text style={{ width: 40, textAlign: "center" }}>x{item.quantity}</Text>
                  <Text style={{ width: 80, textAlign: "right", fontWeight: "700" }}>
                    ₹{((item.menuItem.base_price_paise * item.quantity) / 100).toFixed(2)}
                  </Text>
                </View>
              )}
            />

            <TextInput
              style={styles.notesInput}
              placeholder="Cooking instructions / allergies..."
              value={specialNotes}
              onChangeText={setSpecialNotes}
            />

            <View style={{ flexDirection: "row", justifyContent: "space-between", marginTop: 16 }}>
              <TouchableOpacity style={styles.modalCancelBtn} onPress={() => setShowCartModal(false)}>
                <Text style={{ color: "#627D98", fontWeight: "600" }}>Back</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.modalSubmitBtn} onPress={handleSubmitOrder} disabled={submitting}>
                <Text style={{ color: "#FFF", fontWeight: "700" }}>
                  {submitting ? "Sending..." : `Send Order (₹${(totalPaise / 100).toFixed(2)})`}
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#F5F7FA" },
  banner: { padding: 14, backgroundColor: "#FFFFFF", borderBottomWidth: 1, borderColor: "#E2E8F0", flexDirection: "row", justifyContent: "space-between" },
  bannerTitle: { fontSize: 14, fontWeight: "700", color: "#172B4D" },
  catPill: { paddingHorizontal: 16, paddingVertical: 6, borderRadius: 20, backgroundColor: "#F1F5F9", marginRight: 8 },
  catPillActive: { backgroundColor: "#172B4D" },
  catPillText: { fontSize: 12, fontWeight: "600", color: "#475569" },
  catPillTextActive: { color: "#FFFFFF" },
  foodCard: { backgroundColor: "#FFFFFF", padding: 14, borderRadius: 12, marginBottom: 10, flexDirection: "row", alignItems: "center", borderWidth: 1, borderColor: "#E2E8F0" },
  vegBadge: { fontSize: 10 },
  foodName: { fontSize: 15, fontWeight: "700", color: "#172B4D" },
  foodDesc: { fontSize: 12, color: "#627D98", marginTop: 2 },
  foodPrice: { fontSize: 14, fontWeight: "700", color: "#D6A85F", marginTop: 6 },
  qtyContainer: { flexDirection: "row", alignItems: "center", gap: 8 },
  qtyBtn: { width: 32, height: 32, borderRadius: 16, backgroundColor: "#172B4D", alignItems: "center", justifyContent: "center" },
  qtyBtnText: { color: "#FFF", fontSize: 18, fontWeight: "700" },
  qtyText: { fontSize: 15, fontWeight: "700", color: "#172B4D" },
  cartBar: { position: "absolute", bottom: 0, left: 0, right: 0, height: 70, backgroundColor: "#172B4D", paddingHorizontal: 20, flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  reviewBtn: { backgroundColor: "#D6A85F", paddingHorizontal: 18, paddingVertical: 10, borderRadius: 8 },
  modalOverlay: { flex: 1, backgroundColor: "rgba(0,0,0,0.5)", justifyContent: "flex-end" },
  modalContent: { backgroundColor: "#FFF", borderTopLeftRadius: 20, borderTopRightRadius: 20, padding: 20 },
  modalTitle: { fontSize: 16, fontWeight: "700", color: "#172B4D" },
  cartRow: { flexDirection: "row", alignItems: "center", paddingVertical: 6, borderBottomWidth: 1, borderColor: "#F1F5F9" },
  notesInput: { borderWidth: 1, borderColor: "#CBD5E1", borderRadius: 8, padding: 10, fontSize: 13, marginTop: 8 },
  modalCancelBtn: { padding: 12 },
  modalSubmitBtn: { backgroundColor: "#16A34A", paddingVertical: 12, paddingHorizontal: 20, borderRadius: 8 },
});
