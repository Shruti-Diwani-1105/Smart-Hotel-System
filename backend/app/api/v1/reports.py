from datetime import datetime, date, timedelta
from typing import Optional
from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session
from backend.app.database.session import get_db
from backend.app.models.billing import Invoice, Payment
from backend.app.models.hotel import Room, RoomBooking
from backend.app.models.staff_expense import Expense
from backend.app.api.deps import RequireRoles

router = APIRouter(prefix="/reports", tags=["Reports & Analytics"])

@router.get("/sales", dependencies=[Depends(RequireRoles(["admin", "cashier"]))])
def get_sales_report(
    start_date: Optional[date] = None,
    end_date: Optional[date] = None,
    db: Session = Depends(get_db)
):
    if not start_date:
        start_date = date.today() - timedelta(days=30)
    if not end_date:
        end_date = date.today()

    start_dt = datetime.combine(start_date, datetime.min.time())
    end_dt = datetime.combine(end_date, datetime.max.time())

    invoices = db.query(Invoice).filter(
        Invoice.created_at >= start_dt,
        Invoice.created_at <= end_dt
    ).order_by(Invoice.created_at.desc()).all()

    total_sales_paise = sum(inv.total_paise for inv in invoices)
    total_tax_paise = sum(inv.tax_paise for inv in invoices)
    total_cgst_paise = sum(inv.cgst_paise for inv in invoices)
    total_sgst_paise = sum(inv.sgst_paise for inv in invoices)
    total_paid_paise = sum(inv.paid_amount_paise for inv in invoices)
    total_outstanding_paise = sum(inv.balance_amount_paise for inv in invoices)

    records = []
    for inv in invoices:
        records.append({
            "invoice_number": inv.invoice_number,
            "date": inv.created_at.strftime("%Y-%m-%d %H:%M"),
            "customer_name": inv.customer.name if inv.customer else "Guest",
            "type": "Hotel Folio" if inv.room_booking_id else "Restaurant",
            "subtotal_paise": inv.subtotal_paise,
            "tax_paise": inv.tax_paise,
            "total_paise": inv.total_paise,
            "paid_amount_paise": inv.paid_amount_paise,
            "status": inv.payment_status
        })

    return {
        "start_date": start_date,
        "end_date": end_date,
        "summary": {
            "invoice_count": len(invoices),
            "total_sales_paise": total_sales_paise,
            "total_tax_paise": total_tax_paise,
            "total_cgst_paise": total_cgst_paise,
            "total_sgst_paise": total_sgst_paise,
            "total_paid_paise": total_paid_paise,
            "total_outstanding_paise": total_outstanding_paise,
        },
        "records": records
    }

@router.get("/tax-gst", dependencies=[Depends(RequireRoles(["admin", "cashier"]))])
def get_tax_gst_report(
    month: Optional[int] = None,
    year: Optional[int] = None,
    db: Session = Depends(get_db)
):
    now = datetime.now()
    target_year = year or now.year
    target_month = month or now.month

    invoices = db.query(Invoice).all()
    filtered = [
        inv for inv in invoices 
        if inv.created_at.year == target_year and inv.created_at.month == target_month
    ]

    cgst = sum(inv.cgst_paise for inv in filtered)
    sgst = sum(inv.sgst_paise for inv in filtered)
    taxable_val = sum(inv.subtotal_paise for inv in filtered)

    return {
        "period": f"{target_year}-{target_month:02d}",
        "taxable_turnover_paise": taxable_val,
        "cgst_liability_paise": cgst,
        "sgst_liability_paise": sgst,
        "total_gst_liability_paise": cgst + sgst,
        "b2c_invoices_count": len(filtered)
    }

@router.get("/profit-loss", dependencies=[Depends(RequireRoles(["admin", "cashier"]))])
def get_profit_loss_report(db: Session = Depends(get_db)):
    all_invoices = db.query(Invoice).all()
    all_expenses = db.query(Expense).all()

    total_revenue_paise = sum(inv.total_paise for inv in all_invoices)
    total_expenses_paise = sum(e.amount_paise for e in all_expenses)
    net_profit_paise = total_revenue_paise - total_expenses_paise

    return {
        "total_revenue_paise": total_revenue_paise,
        "total_expenses_paise": total_expenses_paise,
        "net_profit_paise": net_profit_paise,
        "profit_margin_percent": round((net_profit_paise / total_revenue_paise * 100), 2) if total_revenue_paise > 0 else 0.0
    }
