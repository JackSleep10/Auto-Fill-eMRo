"""Work Order worker lifecycle, thread-safe batch execution, cancellation, and atomic persistence."""
import asyncio
import json
import logging
import os
import threading
import time
from datetime import datetime
from typing import Dict, List, Optional, Tuple

from scraper.config import Config
from scraper.gse_wo_creator import GSEWorkOrderCreator
from scraper.history_store import append_history
from services.master_service import (
    ensure_master_list,
    format_pm_description,
    normalize_priority,
)

logger = logging.getLogger("BatchService")

RESULTS_FILE = Config.BASE_DIR / "data" / "last_batch_results.json"
_BATCH_LOCK = threading.Lock()
_BATCH_CANCEL = threading.Event()
_WORKER_LOCK = threading.Lock()


def load_batch_results() -> List[Dict]:
    if RESULTS_FILE.exists():
        try:
            data = json.loads(RESULTS_FILE.read_text(encoding="utf-8"))
            if isinstance(data, list):
                return data
        except Exception as e:
            logger.error(f"Error reading last_batch_results.json: {e}")
    return []


def save_batch_results(results: List[Dict]) -> None:
    try:
        RESULTS_FILE.parent.mkdir(parents=True, exist_ok=True)
        tmp_path = RESULTS_FILE.with_suffix(".json.tmp")
        tmp_path.write_text(json.dumps(results, ensure_ascii=False, indent=2), encoding="utf-8")
        os.replace(tmp_path, RESULTS_FILE)
    except Exception as e:
        logger.error(f"Error saving last_batch_results.json: {e}")


BATCH_STATE: Dict = {
    "is_running": False,
    "cancel_requested": False,
    "total": 0,
    "current_index": 0,
    "current_gse": "",
    "results": load_batch_results(),
    "logs": [],
    "error": None,
    "started_at": None,
    "finished_at": None,
    "user": "TL248005",
}


def log_batch(msg: str) -> None:
    ts = datetime.now().strftime("%H:%M:%S")
    entry = f"[{ts}] {msg}"
    with _BATCH_LOCK:
        BATCH_STATE["logs"].append(entry)
        if len(BATCH_STATE["logs"]) > 500:
            BATCH_STATE["logs"] = BATCH_STATE["logs"][-500:]
    logger.info(msg)


class GSEWorker:
    """Dedicated background Playwright asyncio worker thread isolated per eMRO user."""

    def __init__(self, user: str = "TL248005"):
        self.user = (user or "TL248005").strip().upper()
        self.lock = threading.Lock()
        self.loop: Optional[asyncio.AbstractEventLoop] = None
        self.thread: Optional[threading.Thread] = None
        self.creator: Optional[GSEWorkOrderCreator] = None
        self.ready = threading.Event()
        self._start_thread()

    def _start_thread(self) -> None:
        self.thread = threading.Thread(
            target=self._run_loop, name=f"GSEWorker-{self.user}", daemon=True
        )
        self.thread.start()
        self.ready.wait(timeout=5)

    def _run_loop(self) -> None:
        self.loop = asyncio.new_event_loop()
        asyncio.set_event_loop(self.loop)
        self.ready.set()
        self.loop.run_forever()

    def run_coro(self, coro, timeout: int = 120):
        if not self.loop or not self.loop.is_running():
            raise RuntimeError(f"Worker event loop for {self.user} is not running.")
        future = asyncio.run_coroutine_threadsafe(coro, self.loop)
        try:
            return future.result(timeout=timeout)
        except Exception:
            future.cancel()
            raise

    def get_creator(self) -> GSEWorkOrderCreator:
        async def _ensure():
            if not self.creator:
                self.creator = GSEWorkOrderCreator(user=self.user, headless=Config.HEADLESS)
                await self.creator.start()
            elif not self.creator.is_alive():
                logger.info(f"[Worker-{self.user}] Browser session closed or expired. Restarting cleanly...")
                try:
                    await self.creator.close()
                except Exception:
                    pass
                self.creator = GSEWorkOrderCreator(user=self.user, headless=Config.HEADLESS)
                await self.creator.start()
            else:
                self.creator.user = self.user
            return self.creator

        return self.run_coro(_ensure(), timeout=60)

    def reset_browser(self) -> None:
        async def _close():
            if self.creator:
                try:
                    await self.creator.close()
                except Exception:
                    pass
                self.creator = None

        if self.loop and self.loop.is_running():
            try:
                self.run_coro(_close(), timeout=15)
            except Exception as e:
                logger.warning(f"[Worker-{self.user}] Reset browser warning: {e}")


USER_WORKERS: Dict[str, GSEWorker] = {}


def get_user_worker(user: str) -> GSEWorker:
    u = (user or "TL248005").strip().upper()
    with _WORKER_LOCK:
        w = USER_WORKERS.get(u)
        if w is None or not w.loop or not w.loop.is_running():
            w = GSEWorker(user=u)
            USER_WORKERS[u] = w
        return w


def get_any_active_worker() -> Optional[GSEWorker]:
    with _WORKER_LOCK:
        active_user = BATCH_STATE.get("user")
        if active_user and active_user in USER_WORKERS:
            return USER_WORKERS[active_user]
        for w in USER_WORKERS.values():
            return w
    return None


def reset_user_worker(user: str) -> None:
    u = (user or "").strip().upper()
    worker = get_user_worker(u)
    worker.reset_browser()
    with _BATCH_LOCK:
        BATCH_STATE["is_running"] = False
        BATCH_STATE["cancel_requested"] = False


def get_batch_state_snapshot() -> Dict:
    with _BATCH_LOCK:
        return {
            "is_running": BATCH_STATE["is_running"],
            "cancel_requested": BATCH_STATE["cancel_requested"],
            "total": BATCH_STATE["total"],
            "current_index": BATCH_STATE["current_index"],
            "current_gse": BATCH_STATE["current_gse"],
            "results": list(BATCH_STATE["results"]),
            "logs": list(BATCH_STATE["logs"]),
            "error": BATCH_STATE["error"],
            "started_at": BATCH_STATE["started_at"],
            "finished_at": BATCH_STATE["finished_at"],
            "user": BATCH_STATE["user"],
        }


def stop_batch_job() -> Tuple[bool, str, Dict]:
    _BATCH_CANCEL.set()
    with _BATCH_LOCK:
        was_running = bool(BATCH_STATE["is_running"])
        if was_running:
            BATCH_STATE["cancel_requested"] = True
            BATCH_STATE["logs"].append(f"[{datetime.now().strftime('%H:%M:%S')}] User requested batch stop...")
        snapshot = dict(BATCH_STATE)
        snapshot["results"] = list(BATCH_STATE["results"])
        snapshot["logs"] = list(BATCH_STATE["logs"])
    if was_running:
        return True, "ส่งคำสั่งหยุด Batch แล้ว (จะหยุดหลังจบรายการปัจจุบัน)", snapshot
    return True, "ไม่มีงาน Batch กำลังทำงานอยู่", snapshot


def _resolve_gse_code(raw_gse: str, master_items: List[Dict]) -> str:
    gse_val = (raw_gse or "").strip().upper()
    if gse_val and not gse_val.startswith("TLM-"):
        if any(isinstance(m, dict) and (m.get("gse") or "").upper() == f"TLM-{gse_val}" for m in master_items):
            return f"TLM-{gse_val}"
    return gse_val


def run_batch_worker(items_to_process: List[Dict], user: str) -> None:
    """Executes prepared batch items on user's Playwright worker and updates BATCH_STATE."""
    u = (user or "TL248005").strip().upper()
    try:
        worker = get_user_worker(u)
        with worker.lock:
            creator = worker.get_creator()
            log_batch(f"Starting batch creation for {len(items_to_process)} items as {u}...")

            with _BATCH_LOCK:
                BATCH_STATE["current_gse"] = "Logging in..."
            worker.run_coro(creator.ensure_logged_in(u), timeout=120)

            results: List[Dict] = []
            total = len(items_to_process)

            async def _run_items():
                for idx, itm in enumerate(items_to_process):
                    if _BATCH_CANCEL.is_set():
                        log_batch(f"Batch cancelled by user before item {idx + 1}/{total}.")
                        break

                    gse_val = itm["gse"]
                    desc_val = itm["description"]
                    prio_val = itm["priority"]

                    with _BATCH_LOCK:
                        BATCH_STATE["current_index"] = idx + 1
                        BATCH_STATE["current_gse"] = gse_val
                    log_batch(f"Creating W/O ({idx + 1}/{total}): GSE {gse_val} | {desc_val} ({prio_val})...")

                    res = await creator.create_single_wo(
                        gse=gse_val,
                        description=desc_val,
                        priority=prio_val,
                        user=u,
                    )
                    results.append(res)

                    with _BATCH_LOCK:
                        BATCH_STATE["results"].append(res)
                        snapshot = list(BATCH_STATE["results"])
                    save_batch_results(snapshot)

                    if res.get("success"):
                        res_copy = dict(res)
                        res_copy["user"] = u
                        append_history([res_copy])
                        log_batch(f"SUCCESS: GSE {gse_val} -> W/O #{res.get('wo_number')} (S/N: {res.get('sn')})")
                    else:
                        log_batch(f"FAILED: GSE {gse_val} -> {res.get('error')}")

                    if _BATCH_CANCEL.is_set():
                        log_batch(f"Batch cancelled by user after item {idx + 1}/{total}.")
                        break

                    await asyncio.sleep(0.5)

            batch_timeout = max(300, total * 120)
            worker.run_coro(_run_items(), timeout=batch_timeout)

            pm_results = [r for r in results if r.get("success") and (r.get("priority") or "").upper() in ("SCHED", "PM")]
            cm_results = [r for r in results if r.get("success") and (r.get("priority") or "").upper() not in ("SCHED", "PM")]

            if pm_results:
                log_batch("Syncing PM results to Monthly PM Tracking Sheet...")
                GSEWorkOrderCreator.sync_to_google_sheet(pm_results)
                log_batch("Monthly PM Sheet sync completed!")

            if cm_results:
                log_batch("Syncing CM results to Master Log Sheet...")
                for r in cm_results:
                    r["user"] = u
                GSEWorkOrderCreator.log_to_google_sheet(cm_results)
                log_batch("Master Log Sheet sync completed!")

            if _BATCH_CANCEL.is_set():
                msg = f"หยุด Batch ตามคำสั่งแล้ว (ดำเนินการเสร็จ {len(results)}/{total} รายการ)"
                with _BATCH_LOCK:
                    BATCH_STATE["error"] = msg
                    BATCH_STATE["current_gse"] = "Stopped"
                log_batch(msg)
            else:
                log_batch(f"Batch task completed! Finished {len(results)} items.")

    except Exception as e:
        logger.exception("Error in batch worker execution")
        err_msg = str(e) or type(e).__name__
        with _BATCH_LOCK:
            if not BATCH_STATE["error"]:
                BATCH_STATE["error"] = err_msg
        log_batch(f"ERROR: {err_msg}")
    finally:
        with _BATCH_LOCK:
            BATCH_STATE["is_running"] = False
            BATCH_STATE["cancel_requested"] = False
            BATCH_STATE["finished_at"] = time.time()


def start_batch_job(user: str, raw_items: List[Dict]) -> Tuple[bool, str, int]:
    """Validates and spawns a single background thread for batch W/O creation."""
    u = (user or "").strip().upper()
    if not u:
        return False, "ไม่พบชื่อผู้ใช้งาน กรุณาเข้าสู่ระบบใหม่", 401
    if not Config.has_emro_account(u):
        return (
            False,
            f"บัญชี '{u}' ยังไม่ได้ตั้งค่าเชื่อมต่อกับระบบ eMRO (ไม่มีรหัสผ่าน/2FA) ไม่สามารถเปิดใบงานได้",
            403,
        )
    if not isinstance(raw_items, list) or not raw_items:
        return False, "ไม่มีรายการให้ดำเนินการ กรุณาเพิ่มรายการก่อน", 400

    master_items = ensure_master_list()
    items_to_process: List[Dict] = []
    for itm in raw_items:
        gse = _resolve_gse_code(itm.get("gse", ""), master_items)
        if not gse:
            continue
        prio = normalize_priority(itm.get("priority"))
        raw_desc = (itm.get("description") or "").strip()
        if prio == "SCHED":
            desc = format_pm_description(raw_desc, "PM")
        else:
            desc = raw_desc or "CM"
        items_to_process.append({"gse": gse, "description": desc, "priority": prio})

    if not items_to_process:
        return False, "ไม่พบรหัสอุปกรณ์ GSE ในรายการ", 400

    with _BATCH_LOCK:
        if BATCH_STATE["is_running"]:
            return False, "มี Batch งานกำลังรันอยู่แล้ว กรุณารอสักครู่", 409

        _BATCH_CANCEL.clear()
        BATCH_STATE["is_running"] = True
        BATCH_STATE["cancel_requested"] = False
        BATCH_STATE["total"] = len(items_to_process)
        BATCH_STATE["current_index"] = 0
        BATCH_STATE["current_gse"] = "Starting..."
        BATCH_STATE["results"] = []
        BATCH_STATE["logs"] = [f"[{datetime.now().strftime('%H:%M:%S')}] Starting batch creation for {len(items_to_process)} items as {u}..."]
        BATCH_STATE["error"] = None
        BATCH_STATE["started_at"] = time.time()
        BATCH_STATE["finished_at"] = None
        BATCH_STATE["user"] = u

    threading.Thread(
        target=run_batch_worker,
        args=(items_to_process, u),
        name=f"BatchRunner-{u}",
        daemon=True,
    ).start()
    return True, f"เริ่มดำเนินการสร้าง {len(items_to_process)} รายการแล้ว (User: {u})", 200


def create_single_wo_job(user: str, gse: str, desc: str, raw_prio: str) -> Tuple[Dict, int]:
    """Creates a single PM or CM Work Order synchronously on the user's Playwright worker."""
    u = (user or "").strip().upper()
    if not u:
        return {"success": False, "error": "ไม่ได้ระบุผู้ใช้งาน กรุณาเข้าสู่ระบบใหม่"}, 401
    if not Config.has_emro_account(u):
        return {
            "success": False,
            "error": f"บัญชี '{u}' ยังไม่ได้ตั้งค่าเชื่อมต่อกับระบบ eMRO (ไม่มีรหัสผ่าน/2FA) ไม่สามารถเปิดใบงานได้",
        }, 403

    master_items = ensure_master_list()
    gse_clean = _resolve_gse_code(gse, master_items)
    if not gse_clean:
        return {"success": False, "error": "กรุณาระบุรหัสอุปกรณ์ GSE"}, 400

    with _BATCH_LOCK:
        if BATCH_STATE["is_running"] and BATCH_STATE.get("user") == u:
            return {
                "success": False,
                "error": "บัญชีนี้กำลังรัน Batch เปิดใบงานอยู่ กรุณารอให้เสร็จหรือกดหยุด Batch ก่อน",
            }, 409

    prio = normalize_priority(raw_prio)
    raw_desc = (desc or "").strip()
    if prio == "SCHED":
        final_desc = format_pm_description(raw_desc, "PM")
    else:
        final_desc = raw_desc or "CM"

    try:
        worker = get_user_worker(u)
        with worker.lock:
            creator = worker.get_creator()
            worker.run_coro(creator.ensure_logged_in(u), timeout=120)
            res = worker.run_coro(
                creator.create_single_wo(gse=gse_clean, description=final_desc, priority=prio, user=u),
                timeout=120,
            )
        res["user"] = u
        if res.get("success"):
            if prio in ("SCHED", "PM"):
                GSEWorkOrderCreator.sync_to_google_sheet([res])
            else:
                GSEWorkOrderCreator.log_to_google_sheet([res])
            append_history([res])
        return res, 200 if res.get("success") else 500
    except Exception as e:
        logger.exception("Error in create-single")
        return {"success": False, "error": str(e)}, 500
