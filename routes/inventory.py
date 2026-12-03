"""Unified Inventory Search & Transaction History routes (/api/inv/*)."""
import io
import os
import sys
from datetime import datetime, timedelta

from flask import Blueprint, jsonify, request, send_file, session

from scraper.config import Config
from services.network_utils import get_lan_ip

_INV_PKG_DIR = str(Config.BASE_DIR / "project_inventory")
if _INV_PKG_DIR not in sys.path:
    sys.path.insert(0, _INV_PKG_DIR)

from inventory import db as inv_db, sync_worker as inv_sync_worker  # noqa: E402
from inventory.config import Config as InvConfig  # noqa: E402

inventory_bp = Blueprint("inventory", __name__)


@inventory_bp.route("/api/inv/status")
def api_inv_status():
    summary = inv_db.status_summary()
    summary["sync"] = inv_sync_worker.get_sync_state()
    summary["locations"] = InvConfig.LOCATIONS
    summary["sync_interval"] = InvConfig.SYNC_INTERVAL_MINUTES
    summary["sync_hours"] = f"{InvConfig.SYNC_START_HOUR:02d}:00–{InvConfig.SYNC_END_HOUR:02d}:00"
    summary["pin_required"] = bool(InvConfig.REFRESH_PIN)
    summary["lan_ip"] = get_lan_ip()
    summary["port"] = int(os.environ.get("PORT", 8000))
    return jsonify(summary)


@inventory_bp.route("/api/inv/search")
def api_inv_search():
    q = request.args.get("q", "").strip()
    status = request.args.get("status", "all").strip().lower()
    location = request.args.get("location", "").strip().upper() or None
    try:
        limit = min(int(request.args.get("limit", "2000")), 5000)
    except ValueError:
        limit = 2000
    sort_by = request.args.get("sort_by", "pn").strip().lower()
    sort_dir = request.args.get("sort_dir", "asc").strip().lower()
    data = inv_db.search(
        q=q, status=status, location=location, limit=limit, sort_by=sort_by, sort_dir=sort_dir
    )
    return jsonify(data)


@inventory_bp.route("/api/inv/item-history")
def api_inv_item_history():
    location = request.args.get("location", InvConfig.LOCATIONS[0]).strip().upper()
    pn = request.args.get("pn", "").strip()
    if not pn:
        return jsonify({"items": [], "transactions": []})
    return jsonify({
        "items": inv_db.item_history(location, pn),
        "transactions": inv_db.item_transactions(location, pn),
    })


@inventory_bp.route("/api/inv/transactions")
def api_inv_transactions():
    q = request.args.get("q", "").strip()
    tx_type = request.args.get("tx_type", "all").strip()
    try:
        days = int(request.args.get("days", "0"))
    except ValueError:
        days = 0
    location = request.args.get("location", "").strip().upper() or None
    sort_by = request.args.get("sort_by", "tx_datetime").strip()
    sort_dir = request.args.get("sort_dir", "desc").strip()
    since = None
    if days == 1:
        since = datetime.now().strftime("%Y-%m-%d 00:00:00")
    elif days > 1:
        since = (datetime.now() - timedelta(days=days - 1)).strftime("%Y-%m-%d 00:00:00")
    data = inv_db.search_transactions(
        q=q,
        tx_type=tx_type,
        since=since,
        location=location,
        sort_by=sort_by,
        sort_dir=sort_dir,
        limit=2000,
    )
    return jsonify(data)


@inventory_bp.route("/api/inv/changes")
def api_inv_changes():
    try:
        days = int(request.args.get("days", "1"))
    except ValueError:
        days = 1
    location = request.args.get("location", "").strip().upper() or None
    if days <= 1:
        since = datetime.now().strftime("%Y-%m-%d 00:00:00")
    else:
        since = (datetime.now() - timedelta(days=days - 1)).strftime("%Y-%m-%d 00:00:00")
    items = inv_db.changes_since(since, location=location)
    return jsonify({"since": since, "total": len(items), "items": items})


@inventory_bp.route("/api/inv/refresh", methods=["POST"])
def api_inv_refresh():
    body = request.get_json(silent=True) or {}
    pin = str(body.get("pin", "")).strip()
    if InvConfig.REFRESH_PIN and pin != InvConfig.REFRESH_PIN:
        return jsonify({"ok": False, "error": "รหัส PIN ไม่ถูกต้อง"}), 403

    user_label = session.get("user") or "user"
    started = inv_sync_worker.trigger_sync_async(triggered_by=f"manual-web:{user_label}")
    if not started:
        return jsonify({"ok": False, "error": "ระบบกำลังดึงข้อมูลอยู่แล้ว กรุณารอสักครู่"}), 409
    return jsonify({"ok": True, "message": "เริ่มดึงข้อมูลจาก eMRO แล้ว"})


@inventory_bp.route("/api/inv/export.xlsx")
def api_inv_export_xlsx():
    import openpyxl
    from openpyxl.styles import Alignment, Font, PatternFill

    q = request.args.get("q", "").strip()
    status = request.args.get("status", "all").strip().lower()
    sort_by = request.args.get("sort_by", "pn").strip().lower()
    sort_dir = request.args.get("sort_dir", "asc").strip().lower()
    rows = inv_db.export_rows(q=q, status=status, sort_by=sort_by, sort_dir=sort_dir)

    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = "Inventory"

    headers = [
        "Location", "P/N", "Description", "Bin", "Batch", "S/N",
        "Avbl", "Rsvd", "UOM", "Status", "Last Seen", "Out Since",
    ]
    ws.append(headers)

    header_fill = PatternFill("solid", fgColor="18181B")
    header_font = Font(bold=True, color="FFFFFF")
    for col_idx in range(1, len(headers) + 1):
        cell = ws.cell(row=1, column=col_idx)
        cell.fill = header_fill
        cell.font = header_font
        cell.alignment = Alignment(horizontal="center", vertical="center")

    for r in rows:
        ws.append([r.get(h, "") for h in headers])

    widths = [10, 20, 48, 12, 14, 18, 10, 10, 8, 10, 20, 20]
    for idx, w in enumerate(widths, start=1):
        col_letter = openpyxl.utils.get_column_letter(idx)
        ws.column_dimensions[col_letter].width = w

    buf = io.BytesIO()
    wb.save(buf)
    buf.seek(0)
    stamp = datetime.now().strftime("%Y%m%d_%H%M")
    return send_file(
        buf,
        as_attachment=True,
        download_name=f"Inventory_DM01_{stamp}.xlsx",
        mimetype="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    )


@inventory_bp.route("/api/inv/export-transactions.xlsx")
def api_inv_export_transactions_xlsx():
    import openpyxl
    from openpyxl.styles import Alignment, Font, PatternFill

    q = request.args.get("q", "").strip()
    tx_type = request.args.get("tx_type", "all").strip()
    try:
        days = int(request.args.get("days", "0"))
    except ValueError:
        days = 0
    sort_by = request.args.get("sort_by", "tx_datetime").strip()
    sort_dir = request.args.get("sort_dir", "desc").strip()
    since = None
    if days == 1:
        since = datetime.now().strftime("%Y-%m-%d 00:00:00")
    elif days > 1:
        since = (datetime.now() - timedelta(days=days - 1)).strftime("%Y-%m-%d 00:00:00")

    rows = inv_db.search_transactions(
        q=q, tx_type=tx_type, since=since, sort_by=sort_by, sort_dir=sort_dir, limit=50000
    )["items"]

    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = "Transaction History"

    headers = [
        "Created Date", "Type", "P/N", "Description", "Qty", "UOM", "GSE / A/C", "W/O - S/O",
        "Issued To", "Issued To Name", "Created By", "Created Name", "Location", "Bin", "Batch",
        "S/N", "Condition", "Transaction No", "Status",
    ]
    ws.append(headers)

    header_fill = PatternFill("solid", fgColor="18181B")
    header_font = Font(bold=True, color="FFFFFF")
    for col_idx in range(1, len(headers) + 1):
        cell = ws.cell(row=1, column=col_idx)
        cell.fill = header_fill
        cell.font = header_font
        cell.alignment = Alignment(horizontal="center", vertical="center")

    for r in rows:
        ws.append([
            r.get("created_date") or r.get("tx_datetime", ""),
            r.get("transaction_type", ""),
            r.get("pn", ""),
            r.get("description", ""),
            r.get("qty", ""),
            r.get("uom", ""),
            r.get("ac") or r.get("ac_gse", ""),
            r.get("wo_so", ""),
            r.get("issued_to", ""),
            r.get("issued_to_name", ""),
            r.get("created_by", ""),
            r.get("created_name", ""),
            r.get("location", ""),
            r.get("bin", ""),
            r.get("batch", ""),
            r.get("sn", ""),
            r.get("condition", ""),
            r.get("transaction_no", ""),
            r.get("status", ""),
        ])

    widths = [18, 12, 20, 44, 8, 7, 14, 14, 12, 22, 12, 22, 10, 12, 14, 16, 10, 18, 10]
    for idx, w in enumerate(widths, start=1):
        ws.column_dimensions[openpyxl.utils.get_column_letter(idx)].width = w

    buf = io.BytesIO()
    wb.save(buf)
    buf.seek(0)
    stamp = datetime.now().strftime("%Y%m%d_%H%M")
    return send_file(
        buf,
        as_attachment=True,
        download_name=f"Transaction_History_DM01_{stamp}.xlsx",
        mimetype="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    )
