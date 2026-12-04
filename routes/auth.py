"""Authentication, dashboard HTML delivery, and application health routes."""
import sys

from flask import Blueprint, jsonify, redirect, render_template_string, request, send_file, session, url_for

from scraper.config import Config
from services.auth_store import LoginRateLimiter, ensure_users_initialized, verify_user_credentials
from services.batch_service import get_batch_state_snapshot, reset_user_worker
from services.master_service import ensure_master_list
from services.network_utils import get_lan_ip

_INV_PKG_DIR = str(Config.BASE_DIR / "project_inventory")
if _INV_PKG_DIR not in sys.path:
    sys.path.insert(0, _INV_PKG_DIR)

from inventory import db as inv_db  # noqa: E402

auth_bp = Blueprint("auth", __name__)
login_rate_limiter = LoginRateLimiter(max_failures=5, window_seconds=300, block_seconds=60)


@auth_bp.route("/login", methods=["GET", "POST"])
def login_page():
    if session.get("logged_in") and session.get("user"):
        return redirect(url_for("auth.index"))

    ensure_users_initialized()
    error = None
    username = ""
    client_ip = request.remote_addr or "unknown"

    if request.method == "POST":
        blocked, retry_after = login_rate_limiter.is_blocked(client_ip)
        username = (request.form.get("username") or "").strip().upper()
        if blocked:
            error = f"ลองเข้าสู่ระบบผิดเกินกำหนด กรุณารออีก {retry_after} วินาทีแล้วลองใหม่"
            login_html = (Config.BASE_DIR / "data" / "login.html").read_text(encoding="utf-8")
            return render_template_string(login_html, error=error, username=username), 429

        password = (request.form.get("password") or "").strip()

        if verify_user_credentials(username, password):
            login_rate_limiter.record_success(client_ip)
            session.permanent = True
            session["logged_in"] = True
            session["user"] = username
            return redirect(url_for("auth.index"))

        now_blocked, wait_sec = login_rate_limiter.record_failure(client_ip)
        if now_blocked:
            error = f"ลองเข้าสู่ระบบผิดเกิน 5 ครั้ง กรุณารอ {wait_sec} วินาที"
        else:
            error = "รหัสพนักงานหรือรหัสผ่านไม่ถูกต้อง (Invalid Credentials)"

    login_html = (Config.BASE_DIR / "data" / "login.html").read_text(encoding="utf-8")
    return render_template_string(login_html, error=error, username=username)


@auth_bp.route("/logout")
def logout():
    session.clear()
    return redirect(url_for("auth.login_page"))


@auth_bp.route("/api/me")
def api_me():
    user = session.get("user", "")
    connected = Config.has_emro_account(user)
    return jsonify({
        "logged_in": bool(session.get("logged_in") or user),
        "user": user,
        "has_emro_account": connected,
        "emro_connected": connected,
        "lan_ip": get_lan_ip(),
        "emro_active_url": Config.get_active_emro_url(),
    })


@auth_bp.route("/api/emro-url", methods=["GET", "POST"])
def api_emro_url():
    if request.method == "GET":
        return jsonify({
            "active_url": Config.get_active_emro_url(),
            "options": Config.get_emro_url_options(),
        })

    data = request.get_json(silent=True) or {}
    target_url = (data.get("url") or "").strip()
    try:
        saved = Config.set_active_emro_url(target_url)
    except ValueError as e:
        return jsonify({"success": False, "error": str(e)}), 400

    batch = get_batch_state_snapshot()
    user = (session.get("user") or "").strip().upper()
    note = f"สลับเว็บ eMRO หลักเป็น {saved} เรียบร้อยแล้ว"
    if not batch.get("is_running") and user:
        try:
            reset_user_worker(user)
        except Exception:
            pass
    elif batch.get("is_running"):
        note = f"บันทึกเว็บ eMRO หลักเป็น {saved} แล้ว (จะมีผลในใบงานรอบถัดไป)"

    return jsonify({
        "success": True,
        "active_url": saved,
        "options": Config.get_emro_url_options(),
        "message": note,
    })


@auth_bp.route("/api/health")
def api_health():
    master = ensure_master_list()
    batch = get_batch_state_snapshot()
    try:
        inv_summary = inv_db.status_summary()
        inv_ok = True
        inv_items = inv_summary.get("counts", {}).get("in_pns", 0)
    except Exception:
        inv_ok = False
        inv_items = 0

    return jsonify({
        "ok": True,
        "status": "ok",
        "master_count": len(master),
        "batch_running": bool(batch.get("is_running")),
        "inv_db_ready": inv_ok,
        "inv_in_pns": inv_items,
    })


@auth_bp.route("/")
def index():
    html_path = Config.BASE_DIR / "data" / "gse_dashboard.html"
    if not html_path.exists():
        return "Dashboard HTML not found at data/gse_dashboard.html", 404
    return send_file(html_path, mimetype="text/html")
