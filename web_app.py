"""Unified GSE Work Order & DM01 Inventory Search Web Application."""
import os
import sys

# Ensure stdout/stderr and logging are fully safe under pythonw.exe
_devnull = open(os.devnull, "w", encoding="utf-8")
if sys.stdout is None:
    sys.stdout = _devnull
if sys.stderr is None:
    sys.stderr = _devnull
if sys.__stdout__ is None:
    sys.__stdout__ = _devnull
if sys.__stderr__ is None:
    sys.__stderr__ = _devnull

import logging
import secrets
from datetime import timedelta
from logging.handlers import RotatingFileHandler
from urllib.parse import urlparse

from flask import Flask, jsonify, redirect, request, session, url_for

from scraper.config import Config

logging.lastResort = None

_LOG_DIR = Config.BASE_DIR / "data" / "logs"
_LOG_DIR.mkdir(parents=True, exist_ok=True)
_log_handlers = [
    RotatingFileHandler(
        _LOG_DIR / "web_app.log",
        maxBytes=5 * 1024 * 1024,
        backupCount=3,
        encoding="utf-8",
    )
]
if sys.stderr and sys.stderr is not _devnull:
    _log_handlers.append(logging.StreamHandler())

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
    handlers=_log_handlers,
    force=True,
)
logger = logging.getLogger("GSEWebApp")

_INV_PKG_DIR = str(Config.BASE_DIR / "project_inventory")
if _INV_PKG_DIR not in sys.path:
    sys.path.insert(0, _INV_PKG_DIR)

from inventory import db as inv_db, sync_worker as inv_sync_worker  # noqa: E402
from inventory.config import Config as InvConfig  # noqa: E402
from routes.auth import auth_bp  # noqa: E402
from routes.inventory import inventory_bp  # noqa: E402
from routes.work_orders import work_orders_bp  # noqa: E402
from services.auth_store import ensure_users_initialized  # noqa: E402
from services.batch_service import BATCH_STATE  # noqa: E402

app = Flask(
    __name__,
    static_folder=str(Config.BASE_DIR / "static"),
    static_url_path="/static",
)
app.secret_key = os.getenv("FLASK_SECRET_KEY") or secrets.token_hex(32)
app.config["PERMANENT_SESSION_LIFETIME"] = timedelta(hours=12)
app.config["SESSION_COOKIE_HTTPONLY"] = True
app.config["SESSION_COOKIE_SAMESITE"] = "Lax"

inv_db.init_db()
ensure_users_initialized()

PUBLIC_PREFIXES = ("/login", "/api/health", "/static/")
STATE_CHANGING_METHODS = ("POST", "PUT", "DELETE", "PATCH")


def _is_same_origin(req) -> bool:
    """Rejects cross-origin browser state mutations while allowing non-browser API clients without Origin/Referer."""
    source = req.headers.get("Origin") or req.headers.get("Referer")
    if not source:
        return True
    parsed = urlparse(source)
    src_host = (parsed.hostname or "").lower()
    if not src_host:
        return False

    allowed_hosts = {req.host.split(":")[0].lower()}
    fwd_host = req.headers.get("X-Forwarded-Host", "")
    if fwd_host:
        allowed_hosts.add(fwd_host.split(",")[0].strip().split(":")[0].lower())
    return src_host in allowed_hosts


@app.before_request
def security_gate():
    if any(request.path.startswith(p) for p in PUBLIC_PREFIXES):
        return None

    if not (session.get("logged_in") or session.get("user")):
        if request.path.startswith("/api/"):
            return jsonify({"error": "Authentication required", "login_required": True}), 401
        return redirect(url_for("auth.login_page"))

    if request.method in STATE_CHANGING_METHODS and request.path.startswith("/api/"):
        if not _is_same_origin(request):
            return jsonify({"success": False, "error": "Cross-origin request blocked (CSRF protection)."}), 403

    return None


@app.after_request
def add_security_headers(response):
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    response.headers.setdefault("X-Frame-Options", "SAMEORIGIN")
    response.headers.setdefault("Referrer-Policy", "same-origin")
    return response


app.register_blueprint(auth_bp)
app.register_blueprint(work_orders_bp)
app.register_blueprint(inventory_bp)


if __name__ == "__main__":
    if sys.stdout is _devnull or sys.stderr is _devnull:
        log_out = open(_LOG_DIR / "stdout.log", "a", encoding="utf-8", buffering=1)
        if sys.stdout is _devnull:
            sys.stdout = log_out
        if sys.stderr is _devnull:
            sys.stderr = log_out

    inv_sync_worker.start_scheduler()

    port = int(os.environ.get("PORT", 8000))
    pid_file = Config.BASE_DIR / "data" / "web_app.pid"
    pid_file.write_text(str(os.getpid()), encoding="utf-8")
    logger.info(f"Starting GSE Work Order Web App on http://0.0.0.0:{port} (PID {os.getpid()})...")
    try:
        from waitress import serve
        serve(app, host="0.0.0.0", port=port, threads=16)
    except ImportError:
        logger.warning("waitress not installed -- falling back to Flask dev server.")
        app.run(host="0.0.0.0", port=port, debug=False, threaded=True)
