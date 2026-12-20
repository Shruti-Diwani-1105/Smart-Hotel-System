from typing import List, Dict, Any
from pydantic import BaseModel

class MetricCard(BaseModel):
    title: str
    value: Any
    subtext: str
    change_percent: float = 0.0
    indicator: str = "neutral"  # positive, negative, neutral

class DashboardMetricsResponse(BaseModel):
    total_revenue_today_paise: int
    restaurant_revenue_paise: int
    hotel_revenue_paise: int
    total_food_orders: int
    completed_orders: int
    pending_orders: int
    occupied_rooms: int
    available_rooms: int
    reserved_rooms: int
    occupancy_rate_percent: float
    today_expenses_paise: int
    outstanding_payments_paise: int
    estimated_net_profit_paise: int

class ChartDataPoint(BaseModel):
    label: str
    value: float

class DashboardChartsResponse(BaseModel):
    daily_revenue_7_days: List[ChartDataPoint]
    revenue_distribution: List[ChartDataPoint]  # Restaurant vs Hotel
    payment_methods_breakdown: List[ChartDataPoint]  # UPI, Cash, Cards
    food_category_sales: List[ChartDataPoint]
