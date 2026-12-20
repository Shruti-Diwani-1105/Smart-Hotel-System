export type UserRole = "owner" | "admin" | "manager" | "receptionist" | "cashier" | "waiter" | "chef";

export interface UserProfile {
  id: string;
  username: string;
  email: string;
  full_name: string;
  role: UserRole;
}

export interface MenuItem {
  id: string;
  category_id: string;
  kitchen_station_id: string;
  name: string;
  code: string;
  description?: string;
  base_price_paise: number;
  tax_rate_percent: number;
  is_veg: boolean;
  is_available: boolean;
  category_name?: string;
  kitchen_station_name?: string;
}

export interface FoodCategory {
  id: string;
  name: string;
  display_order: number;
  icon?: string;
}

export interface TableItem {
  id: string;
  table_number: string;
  seating_capacity: number;
  category: string;
  status: "available" | "occupied" | "reserved" | "waiting_bill";
  running_total_paise?: number;
  active_order_id?: string;
}

export interface RoomBooking {
  id: string;
  booking_code: string;
  room: {
    id: string;
    room_number: string;
  };
  customer: {
    name: string;
    phone: string;
  };
}

export interface CartItem {
  menuItem: MenuItem;
  quantity: number;
  cookingNotes?: string;
}

export interface KitchenTicket {
  kitchen_item_id: string;
  order_id: string;
  order_number: string;
  order_type: string;
  table_number?: string;
  room_number?: string;
  waiter_name: string;
  food_item_name: string;
  quantity: number;
  cooking_notes?: string;
  special_instructions?: string;
  station_name: string;
  status: "new" | "accepted" | "preparing" | "ready";
  created_at: string;
}
