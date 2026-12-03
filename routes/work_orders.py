"""GSE Work Order creation, batch status/cancel, master list, and history routes."""
import io
import logging
import re
from datetime import datetime

from flask import Blueprint, jsonify, request, send_file, session

from scraper.config import Config
from scraper.gse_wo_creator import GSEWorkOrderCreator
from scraper.history_store import load_history
from scraper.sheet_url_sync import sync_online_url_to_sheet
from services.batch_service import (
    create_single_wo_job,
    get_batch_state_snapshot,
    reset_user_worker,
    start_batch_job,
    stop_batch_job,
)
from services.master_service import ensure_master_list, refresh_master_list
from services.network_utils import get_lan_ip

logger = logging.getLogger("WorkOrdersRoutes")

work_orders_bp = Blueprint("work_orders", __name__)


@work_orders_bp.route("/api/gse-master")
def get_gse_master():
    items = ensure_master_list()
    q = request.args.get("q", "").strip().lower()
    if not q:
        return jsonify(items)
    filtered = [
        item for item in items
        if (
            q in item.get("gse", "").lower()
            or q in item.get("type", "").lower()
            or q in item.get("description", "").lower()
            or q in item.get("sn", "").lower()
        )
    ]
    return jsonify(filtered)


@work_orders_bp.route("/api/sync-master-sheet", methods=["POST"])
def api_sync_master_sheet():
    ok, total = refresh_master_list()
    items = ensure_master_list()
    return jsonify({"success": ok, "total": total, "count": total, "items": items})


@work_orders_bp.route("/api/start-batch", methods=["POST"])
def start_batch():
    data = request.get_json(silent=True) or {}
    items = data.get("items", [])
    user = (session.get("user") or data.get("user") or "").strip().upper()
    ok, message, status = start_batch_job(user=user, raw_items=items)
    return jsonify({"success": ok, "message": message}), status


@work_orders_bp.route("/api/stop-batch", methods=["POST"])
def stop_batch():
    ok, message, state = stop_batch_job()
    return jsonify({"success": ok, "message": message, "state": state})


@work_orders_bp.route("/api/batch-status")
def batch_status():
    return jsonify(get_batch_state_snapshot())


@work_orders_bp.route("/api/export-results-excel", methods=["GET", "POST"])
def export_results_excel():
    try:
        import openpyxl
        from openpyxl.styles import Alignment, Border, Font, PatternFill, Side

        body = request.get_json(silent=True) or {}
        items = body.get("items") if request.method == "POST" and body.get("items") else get_batch_state_snapshot().get("results", [])
        valid_items = [itm for itm in items if itm.get("wo_number")]
        if not valid_items:
            return jsonify({"error": "No valid Work Orders in this session to export."}), 400

        wb = openpyxl.Workbook()
        ws = wb.active
        ws.title = "GSE Work Orders"

        header_fill = PatternFill(start_color="0F172A", end_color="0F172A", fill_type="solid")
        header_font = Font(bold=True, color="FFFFFF", name="Segoe UI", size=11)
        data_font = Font(name="Segoe UI", size=10)
        thin_border = Border(
            left=Side(style="thin", color="CBD5E1"),
            right=Side(style="thin", color="CBD5E1"),
            top=Side(style="thin", color="CBD5E1"),
            bottom=Side(style="thin", color="CBD5E1"),
        )
        center_align = Alignment(horizontal="center", vertical="center")

        headers = ["GSE NO.", "DESCRIPTION", "GSE W/O NO.", "GSE S/N", "PRIORITY"]
        ws.append(headers)

        for col_idx in range(1, len(headers) + 1):
            cell = ws.cell(row=1, column=col_idx)
            cell.fill = header_fill
            cell.font = header_font
            cell.alignment = center_align
            cell.border = thin_border
        ws.row_dimensions[1].height = 24

        for r_idx, itm in enumerate(valid_items, start=2):
            row_data = [
                str(itm.get("gse", "")).strip(),
                str(itm.get("description", "")).strip(),
                str(itm.get("wo_number", "")).strip(),
                str(itm.get("sn", "")).strip(),
                str(itm.get("priority", "SCHED")).strip(),
            ]
            ws.append(row_data)
            ws.row_dimensions[r_idx].height = 20
            for c_idx in range(1, len(row_data) + 1):
                cell = ws.cell(row=r_idx, column=c_idx)
                cell.font = data_font
                cell.border = thin_border
                cell.alignment = center_align

        for col in ws.columns:
            max_len = max(len(str(cell.value or "")) for cell in col)
            col_letter = col[0].column_letter
            ws.column_dimensions[col_letter].width = max(max_len + 5, 14)

        bio = io.BytesIO()
        wb.save(bio)
        bio.seek(0)

        filename = f"GSE_WO_Results_{datetime.now().strftime('%Y%m%d_%H%M%S')}.xlsx"
        return send_file(
            bio,
            as_attachment=True,
            download_name=filename,
            mimetype="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        )
    except Exception as e:
        logger.exception("Error exporting batch results Excel")
        return jsonify({"error": str(e)}), 500


@work_orders_bp.route("/api/live-screenshot")
def live_screenshot():
    img_path = Config.SCREENSHOTS_DIR / "live_screen.jpg"
    if not img_path.exists():
        return ("", 204)
    resp = send_file(img_path, mimetype="image/jpeg")
    resp.headers["Cache-Control"] = "no-cache, no-store, must-revalidate"
    return resp


@work_orders_bp.route("/api/create-single", methods=["POST"])
def create_single():
    data = request.get_json(silent=True) or {}
    gse = (data.get("gse") or "").strip().upper()
    desc = (data.get("description") or "").strip()
    prio = (data.get("priority") or "SCHED").strip().upper()
    user = (session.get("user") or data.get("user") or "").strip().upper()

    payload, status = create_single_wo_job(user=user, gse=gse, desc=desc, raw_prio=prio)
    return jsonify(payload), status


@work_orders_bp.route("/api/reset-worker", methods=["POST"])
def reset_worker():
    data = request.get_json(silent=True) or {}
    user = (session.get("user") or data.get("user") or "TL248005").strip().upper()
    reset_user_worker(user)
    return jsonify({"success": True, "message": "Worker browser reset successfully."})


@work_orders_bp.route("/api/init-log-sheet", methods=["POST"])
def init_log_sheet():
    success = GSEWorkOrderCreator.init_log_sheet_headers()
    return jsonify({
        "success": success,
        "message": "Headers initialized on Master Log Sheet" if success else "Failed to initialize headers",
    })


@work_orders_bp.route("/api/sync-online-url", methods=["POST"])
def api_sync_online_url():
    cf_url = ""
    log_file = Config.BASE_DIR / "data" / "cloudflare.log"
    if log_file.exists():
        try:
            content = log_file.read_text(encoding="utf-8", errors="ignore")
            matches = re.findall(r"https://[a-zA-Z0-9-]+\.trycloudflare\.com", content)
            if matches:
                cf_url = matches[-1]
        except Exception:
            pass

    if not cf_url:
        return jsonify({"success": False, "error": "No active Cloudflare online URL found in log."}), 404

    lan_ip = get_lan_ip()
    ok = sync_online_url_to_sheet(cf_url, lan_ip=lan_ip)
    return jsonify({
        "success": ok,
        "cf_url": cf_url,
        "lan_ip": lan_ip,
        "message": "Online URL synced to Google Sheet successfully!" if ok else "Failed to sync to Google Sheet",
    })


@work_orders_bp.route("/api/sync-sheets", methods=["POST"])
def sync_sheets():
    data = request.get_json(silent=True) or {}
    items = data.get("items", [])
    if not items:
        items = get_batch_state_snapshot().get("results", [])
    if not items:
        return jsonify({"success": False, "message": "No items to sync."}), 400

    ok = GSEWorkOrderCreator.sync_to_google_sheet(items)
    return jsonify({"success": ok})


@work_orders_bp.route("/api/history")
def get_work_order_history():
    items = load_history()
    items_reversed = list(reversed(items))

    q = request.args.get("q", "").strip().lower()
    type_filter = request.args.get("type", "").strip().upper()

    filtered = []
    pm_count = 0
    cm_count = 0

    for itm in items_reversed:
        prio = (itm.get("priority") or "SCHED").upper()
        is_pm = prio in ("SCHED", "PM")
        is_cm = not is_pm

        if is_pm:
            pm_count += 1
        else:
            cm_count += 1

        if type_filter == "PM" and not is_pm:
            continue
        if type_filter == "CM" and not is_cm:
            continue

        if q:
            match_fields = [
                itm.get("wo_number", ""),
                itm.get("gse", ""),
                itm.get("sn", ""),
                itm.get("description", ""),
                itm.get("user", ""),
                itm.get("created_at", ""),
            ]
            if not any(q in str(f).lower() for f in match_fields):
                continue

        filtered.append(itm)

    return jsonify({
        "total": len(items),
        "pm_count": pm_count,
        "cm_count": cm_count,
        "filtered_count": len(filtered),
        "items": filtered,
    })
