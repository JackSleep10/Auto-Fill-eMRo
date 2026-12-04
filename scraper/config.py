import json
import os
import threading
from pathlib import Path
from typing import Dict, List
from urllib.parse import urlparse

from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent.parent

load_dotenv(BASE_DIR / ".env", override=True)

_EMRO_SERVER_LOCK = threading.Lock()


class Config:
    BASE_DIR = BASE_DIR
    DEFAULT_EMRO_URLS = [
        "https://emro.lionairthai.com/emro/Home.trax",
        "https://emro.malindoair.com/emro/Home.trax",
        "https://emro.lionair.com/emro/Home.trax",
    ]
    EMRO_URL = os.getenv("EMRO_URL", "https://emro.lionairthai.com/emro/Home.trax").strip()
    EMRO_FALLBACK_URL = os.getenv("EMRO_FALLBACK_URL", "https://emro.malindoair.com/emro/Home.trax").strip()
    EMRO_USERNAME = os.getenv("EMRO_USERNAME", "")
    EMRO_PASSWORD = os.getenv("EMRO_PASSWORD", "")
    EMRO_TOTP_SECRET = os.getenv("EMRO_TOTP_SECRET", "").strip()
    EMRO_SERVER_FILE = BASE_DIR / "data" / "emro_server.json"

    # Credentials are read ONLY from .env (never hardcode passwords / TOTP secrets here)
    EMRO_USERS = {
        "TL248005": {
            "password": os.getenv("EMRO_USER_TL248005_PASS") or os.getenv("EMRO_PASSWORD", ""),
            "totp_secret": (os.getenv("EMRO_USER_TL248005_SECRET") or os.getenv("EMRO_TOTP_SECRET", "")).strip()
        },
        "TL248006": {
            "password": os.getenv("EMRO_USER_TL248006_PASS", ""),
            "totp_secret": os.getenv("EMRO_USER_TL248006_SECRET", "").strip()
        }
    }

    @classmethod
    def _configured_emro_urls(cls) -> List[str]:
        candidates: List[str] = []
        raw_list = os.getenv("EMRO_URLS", "")
        for u in raw_list.split(","):
            u = u.strip()
            if u and u not in candidates:
                candidates.append(u)
        for u in [cls.EMRO_URL, cls.EMRO_FALLBACK_URL, *cls.DEFAULT_EMRO_URLS]:
            u = (u or "").strip()
            if u and u not in candidates:
                candidates.append(u)
        return candidates

    @classmethod
    def _read_saved_active_url(cls) -> str:
        target = cls.EMRO_SERVER_FILE
        with _EMRO_SERVER_LOCK:
            if target.exists():
                try:
                    data = json.loads(target.read_text(encoding="utf-8"))
                    if isinstance(data, dict):
                        return str(data.get("active_url", "")).strip()
                except Exception:
                    pass
        return ""

    @classmethod
    def get_emro_urls(cls) -> List[str]:
        urls = cls._configured_emro_urls()
        active = cls._read_saved_active_url()
        if active and active in urls:
            return [active, *[u for u in urls if u != active]]
        return urls

    @classmethod
    def get_active_emro_url(cls) -> str:
        return cls.get_emro_urls()[0]

    @classmethod
    def set_active_emro_url(cls, url: str) -> str:
        clean = (url or "").strip()
        urls = cls._configured_emro_urls()
        if clean not in urls and clean.endswith("/emro/"):
            with_home = f"{clean}Home.trax"
            if with_home in urls:
                clean = with_home
        if clean not in urls:
            raise ValueError(f"Unsupported eMRO URL: {url}")

        target = cls.EMRO_SERVER_FILE
        with _EMRO_SERVER_LOCK:
            target.parent.mkdir(parents=True, exist_ok=True)
            tmp_path = target.with_suffix(".json.tmp")
            tmp_path.write_text(json.dumps({"active_url": clean}, indent=2), encoding="utf-8")
            os.replace(tmp_path, target)
        return clean

    @classmethod
    def get_emro_url_options(cls) -> List[Dict[str, str]]:
        urls = cls._configured_emro_urls()
        labels = {
            "emro.lionairthai.com": "Thai Lion Air (lionairthai.com)",
            "emro.malindoair.com": "Batik Air Malaysia (malindoair.com)",
            "emro.lionair.com": "Lion Air Group (lionair.com)",
        }
        options: List[Dict[str, str]] = []
        for u in urls:
            host = (urlparse(u).hostname or u).lower()
            options.append({
                "url": u,
                "host": host,
                "label": labels.get(host, host),
            })
        return options

    @classmethod
    def has_emro_account(cls, user: str) -> bool:
        if not user:
            return False
        u = user.strip().upper()
        cred = cls.EMRO_USERS.get(u)
        if not cred:
            return False
        return bool(cred.get("totp_secret"))

    POLL_INTERVAL_SECONDS = int(os.getenv("POLL_INTERVAL_SECONDS", "60"))
    MONITOR_LOCATION = os.getenv("MONITOR_LOCATION", "DM01")

    HEADLESS = os.getenv("HEADLESS", "false").lower() in ("true", "1", "yes")

    # Google Sheets Apps Script Webhook URLs & Sheet IDs (configured in .env)
    APPS_SCRIPT_URL = os.getenv("APPS_SCRIPT_URL", "")
    SPREADSHEET_ID = os.getenv("SPREADSHEET_ID", "")
    LOG_SPREADSHEET_ID = os.getenv("LOG_SPREADSHEET_ID", "")
    LOG_APPS_SCRIPT_URL = os.getenv("LOG_APPS_SCRIPT_URL", "")
    MASTER_SHEET_CSV_URL = os.getenv("MASTER_SHEET_CSV_URL", "")

    # Path configurations
    SESSION_DIR = BASE_DIR / "data" / "browser_session"
    SCREENSHOTS_DIR = BASE_DIR / "data" / "screenshots"
    CACHE_FILE = BASE_DIR / "data" / "cache.json"
