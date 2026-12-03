"""GSE Master List synchronization, atomic CSV caching, and W/O description helpers."""
import csv
import logging
import os
import re
import threading
from pathlib import Path
from typing import Dict, List, Optional, Tuple

import requests

from scraper.config import Config

logger = logging.getLogger("MasterService")

MASTER_CSV_PATH = Config.BASE_DIR / "data" / "gse_master_list.csv"
_MASTER_LOCK = threading.Lock()
_GSE_MASTER_CACHE: Optional[List[Dict]] = None

PM_MONTHS = {"JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"}


def normalize_priority(raw_prio: Optional[str]) -> str:
    p = (raw_prio or "SCHED").strip().upper()
    if p in ("SCHED", "PM"):
        return "SCHED"
    if p in ("UNSCHED", "CM"):
        return "UNSCHED"
    return "SCHED"


def format_pm_description(raw_desc: str, default_desc: str = "PM") -> str:
    """Formats short PM code/month inputs (e.g. 'A' -> 'PM A', 'OCT' -> 'PM OCT', 'PMOCT' -> 'PM OCT')."""
    d = (raw_desc or "").strip().upper()
    if not d:
        return default_desc
    if re.match(r"^[A-Z]$", d):
        return f"PM {d}"
    pmm = re.match(r"^PM[-_ ]?([A-Z])$", d)
    if pmm:
        return f"PM {pmm.group(1)}"
    if d in PM_MONTHS:
        return f"PM {d}"
    pm_m = re.match(r"^PM[-_ ]?([A-Z]{3,4})$", d)
    if pm_m and pm_m.group(1) in PM_MONTHS:
        return f"PM {pm_m.group(1)}"
    return d


def sync_master_from_google_sheet(csv_url: Optional[str] = None, csv_path: Optional[Path] = None) -> bool:
    """Downloads GSE Master List CSV from configured Google Sheet URL and atomically replaces local cache."""
    global _GSE_MASTER_CACHE
    url = (csv_url or os.getenv("MASTER_SHEET_CSV_URL", "") or Config.MASTER_SHEET_CSV_URL).strip()
    target = csv_path or MASTER_CSV_PATH
    if not url:
        logger.warning("[GSE Master] MASTER_SHEET_CSV_URL is not configured.")
        return False

    try:
        logger.info("[GSE Master] Syncing GSE Master List from Google Sheets...")
        resp = requests.get(url, timeout=20)
        if resp.status_code == 200 and "GSE NO." in resp.text:
            target.parent.mkdir(parents=True, exist_ok=True)
            tmp_path = target.with_suffix(".csv.tmp")
            tmp_path.write_text(resp.text, encoding="utf-8")
            os.replace(tmp_path, target)
            with _MASTER_LOCK:
                _GSE_MASTER_CACHE = None
            logger.info("[GSE Master] Successfully synced GSE Master List CSV atomically.")
            return True
    except Exception as e:
        logger.warning(f"[GSE Master] Could not sync from Google Sheets (using local cache): {e}")
    return False


def load_gse_master_list(csv_path: Optional[Path] = None) -> List[Dict]:
    """Reads GSE equipment master data from CSV using exact dashboard field names."""
    target = csv_path or MASTER_CSV_PATH
    items: List[Dict] = []
    if not target.exists():
        return items
    try:
        with open(target, "r", encoding="utf-8-sig", errors="ignore") as f:
            reader = csv.DictReader(f)
            for row in reader:
                gse_no = (row.get("GSE NO.") or "").strip()
                if not gse_no:
                    continue
                items.append({
                    "gse": gse_no,
                    "type": (row.get("TYPE") or "").strip(),
                    "brand": (row.get("BRAND") or "").strip(),
                    "sn": (row.get("GSE S/N") or "").strip(),
                    "model": (row.get("MODEL or P/N") or "").strip(),
                    "engine": (row.get("ENGINE") or "").strip(),
                    "description": (row.get("DESCRIPTION") or "").strip(),
                    "station": (row.get("STATION") or "").strip(),
                    "status": (row.get("STATUS") or "").strip(),
                    "emro_status": (row.get("EMRO STATUS", "ACTIVE") or "ACTIVE").strip().upper(),
                })
    except Exception as e:
        logger.error(f"Error loading GSE master CSV: {e}")
    return items


def ensure_master_list() -> List[Dict]:
    global _GSE_MASTER_CACHE
    with _MASTER_LOCK:
        if _GSE_MASTER_CACHE is not None:
            return _GSE_MASTER_CACHE
    if not MASTER_CSV_PATH.exists():
        sync_master_from_google_sheet()
    loaded = load_gse_master_list()
    with _MASTER_LOCK:
        _GSE_MASTER_CACHE = loaded
    return loaded


def refresh_master_list() -> Tuple[bool, int]:
    ok = sync_master_from_google_sheet()
    data = ensure_master_list()
    return ok, len(data)
