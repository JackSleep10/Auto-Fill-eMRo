import asyncio
import os
import json
import logging
from datetime import datetime
from pathlib import Path
from typing import List, Dict, Optional, Callable
import requests
from playwright.async_api import async_playwright, BrowserContext, Page

from scraper.config import Config
from scraper.emro_auth import check_error_banner, dismiss_any_popups, login_emro_page

logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(message)s")
logger = logging.getLogger("GSEWorkOrderCreator")

class GSEWorkOrderCreator:
    def __init__(self, user: str = "TL248005", headless: bool = False, slow_mo: int = 50):
        self.user = (user or "TL248005").strip().upper()
        self.headless = headless
        self.slow_mo = slow_mo
        self.playwright = None
        self.context: Optional[BrowserContext] = None
        self.page: Optional[Page] = None
        self.current_user: Optional[str] = None

    def is_alive(self) -> bool:
        """Checks if browser context and page are active and responsive."""
        try:
            return bool(self.context and self.page and not self.page.is_closed())
        except Exception:
            return False

    async def start(self):
        """Initializes the Playwright persistent browser session for this specific user."""
        user_session_dir = Config.SESSION_DIR / self.user
        user_session_dir.mkdir(parents=True, exist_ok=True)
        logger.info(f"[GSE Creator] Launching browser session for {self.user} (headless={self.headless}, slow_mo={self.slow_mo}ms, dir={user_session_dir})...")
        self.playwright = await async_playwright().start()
        self.context = await self.playwright.chromium.launch_persistent_context(
            user_data_dir=str(user_session_dir),
            headless=self.headless,
            slow_mo=self.slow_mo,
            args=["--start-maximized"] if not self.headless else [],
            no_viewport=True if not self.headless else False,
            viewport=None if not self.headless else {"width": 1440, "height": 900}
        )
        self.page = self.context.pages[0] if self.context.pages else await self.context.new_page()
        if not self.headless:
            try:
                await self.page.bring_to_front()
            except Exception:
                pass

    async def capture_live_screen(self, label: str = ""):
        """Captures current screen and atomically swaps live_screen.jpg for UI streaming."""
        try:
            if self.page:
                path = Config.SCREENSHOTS_DIR / "live_screen.jpg"
                tmp_path = Config.SCREENSHOTS_DIR / "live_screen.tmp.jpg"
                path.parent.mkdir(parents=True, exist_ok=True)
                await self.page.screenshot(path=str(tmp_path), type="jpeg", quality=75)
                os.replace(tmp_path, path)
        except Exception:
            pass

    async def close(self):
        """Closes browser session."""
        if self.context:
            await self.context.close()
        if self.playwright:
            await self.playwright.stop()
        logger.info("[GSE Creator] Browser closed.")

    async def ensure_logged_in(self, user: Optional[str] = None) -> bool:
        """Navigates to eMRO and handles login and 2FA if required."""
        user_upper = (user or self.user or Config.EMRO_USERNAME or "").strip().upper()
        if not user_upper:
            raise ValueError("No user specified for eMRO login.")
        if not Config.has_emro_account(user_upper):
            raise ValueError(f"บัญชี '{user_upper}' ยังไม่ได้เชื่อมต่อกับระบบ eMRO (ไม่มีรหัสผ่าน/2FA) กรุณาติดต่อผู้ดูแลระบบเพื่อลงทะเบียนก่อนเปิดใบงาน")

        cred = Config.EMRO_USERS[user_upper]

        # Fast-path check: if already logged in as THIS EXACT USER on eMRO, skip reload!
        if self.current_user == user_upper and self.page and not self.page.is_closed():
            try:
                curr_url = self.page.url
                if ("emro.lionair.com" in curr_url or "emro.lionairthai.com" in curr_url) and ("Home.trax" in curr_url or "Dashboard" in curr_url):
                    submit_btn = self.page.locator('#mainForm\\:j_idt169, button:has-text("Submit")').first
                    if not await submit_btn.is_visible():
                        logger.info(f"[GSE Creator] Session already active and logged in as {user_upper}.")
                        return True
            except Exception:
                pass

        # If switching user from another logged-in user, clear cookies/session
        if self.current_user and self.current_user != user_upper and self.context:
            logger.info(f"[GSE Creator] Switching eMRO user from {self.current_user} to {user_upper}. Resetting session...")
            try:
                await self.context.clear_cookies()
            except Exception:
                pass
            self.current_user = None

        # Build list of URLs to try (primary + fallback)
        target_urls = [Config.EMRO_URL]
        fallback_url = getattr(Config, "EMRO_FALLBACK_URL", None)
        if fallback_url and fallback_url != Config.EMRO_URL and fallback_url not in target_urls:
            target_urls.append(fallback_url)

        await login_emro_page(
            page=self.page,
            user_upper=user_upper,
            password=cred.get("password") or Config.EMRO_PASSWORD,
            totp_secret=cred.get("totp_secret") or Config.EMRO_TOTP_SECRET,
            target_urls=target_urls,
            screenshots_dir=Config.SCREENSHOTS_DIR,
            on_capture=self.capture_live_screen,
            log_prefix="[GSE Creator]",
        )
        self.current_user = user_upper
        return True

    async def dismiss_any_popups(self) -> bool:
        """Dismisses eMRO dialogs, confirmations, and lingering PrimeFaces overlays."""
        return await dismiss_any_popups(self.page, log_prefix="[GSE Creator]")

    async def open_new_detail_tab(self) -> Page:
        """Navigates to Favorites -> GSE W/O -> Clicks '+ New Detail'."""
        await self.dismiss_any_popups()

        new_detail_btn = self.page.locator('button:has-text("New Detail"), a:has-text("New Detail"), [id*="newDetail" i]').first
        # Only navigate if + New Detail is not already visible on the current page
        if not await new_detail_btn.is_visible():
            logger.info("[GSE Creator] Navigating to GSE W/O module...")
            fav = self.page.locator(':text("Favorites")').first
            try:
                await fav.wait_for(state="visible", timeout=8000)
            except Exception:
                await self.dismiss_any_popups()
                await fav.wait_for(state="visible", timeout=5000)

            await fav.click()
            await asyncio.sleep(0.5)

            gse_btn = self.page.locator('span:text-is("GSE W/O"), a:text-is("GSE W/O")').first
            if not await gse_btn.is_visible():
                await fav.click()
                await asyncio.sleep(0.5)

            await gse_btn.wait_for(state="visible", timeout=6000)
            await gse_btn.click()
            await asyncio.sleep(1.5)
            await self.dismiss_any_popups()
        else:
            logger.info("[GSE Creator] Already on GSE W/O module, clicking + New Detail directly...")

        # Check and close older tabs to ensure we never hit eMRO's max tab limit
        try:
            close_buttons = self.page.locator("ul.ui-tabs-nav li .ui-icon-close, ul.ui-tabview-nav li .ui-icon-close")
            tab_cnt = await close_buttons.count()
            if tab_cnt > 2:
                for idx in range(tab_cnt - 1):
                    btn = close_buttons.nth(idx)
                    if await btn.is_visible():
                        await btn.click()
                        await asyncio.sleep(0.3)
        except Exception:
            pass

        # Click + New Detail
        if not await new_detail_btn.is_visible():
            new_detail_btn = self.page.locator('button:has-text("New Detail"), a:has-text("New Detail"), [id*="newDetail" i]').first
            if not await new_detail_btn.is_visible():
                await asyncio.sleep(1)

        await new_detail_btn.click()
        # Fast Smart Wait: wait for Category input in the new tab to be visible
        try:
            cat_inp = self.page.locator("div.ui-tabs-panel:visible div[id$='_wo_category'] input, div.ui-tabview-panel:visible div[id$='_wo_category'] input, input[id*='category' i]").last
            await cat_inp.wait_for(state="visible", timeout=3500)
        except Exception:
            await asyncio.sleep(1)

        await self.dismiss_any_popups()
        await self.capture_live_screen("opened_new_detail")
        return self.page

    async def create_single_wo(
        self,
        gse: str,
        description: str,
        priority: str = "SCHED",
        category: str = "GSE MAIN",
        company: str = "TLM",
        location: str = "DMK",
        site: str = "APRON",
        expenditure: str = "GSE WO",
        user: Optional[str] = None
    ) -> Dict:
        """
        Creates a single GSE Work Order in eMRO.
        Returns a dict with generated details: { success, wo_number, gse, sn, description, priority, error }
        """
        now = datetime.now()
        actual_user = (user or self.user or self.current_user or Config.EMRO_USERNAME or "").strip().upper()
        result = {
            "success": False,
            "wo_number": "",
            "gse": gse.strip().upper(),
            "sn": "",
            "priority": priority.strip().upper(),
            "description": description.strip(),
            "user": actual_user,
            "created_at": now.strftime("%Y-%m-%d %H:%M:%S"),
            "date": f"{now.month}/{now.day}/{now.year}",
            "error": ""
        }

        try:
            # 1. Open new detail tab
            await self.open_new_detail_tab()

            # 2. Scope to the newest active tab panel
            active_panel = self.page.locator("div.ui-tabs-panel:visible, div.ui-tabview-panel:visible").last

            # 3. Select Company (TLM)
            comp_box = active_panel.locator("div[id$='_gl_company']").first
            company_dropdown = comp_box.locator("div.ui-selectonemenu").first
            if not await company_dropdown.is_visible():
                company_dropdown = active_panel.locator("div.ui-selectonemenu:not(.ui-state-disabled)").first

            if await company_dropdown.is_visible():
                lbl_elem = company_dropdown.locator("label.ui-selectonemenu-label").first
                curr_label = (await lbl_elem.inner_text()).strip() if await lbl_elem.is_visible() else ""
                logger.info(f"[GSE Creator] Current Company is '{curr_label}' (target: '{company}')")

                if curr_label != company:
                    logger.info(f"[GSE Creator] Opening Company dropdown to switch to '{company}'...")
                    trigger = company_dropdown.locator("div.ui-selectonemenu-trigger, label.ui-selectonemenu-label").first
                    await trigger.click()
                    await asyncio.sleep(0.8)

                    option = self.page.locator(f"li.ui-selectonemenu-item:visible").filter(has_text=company).first
                    if not await option.is_visible():
                        option = self.page.locator(f"li[data-label='{company}']").first

                    if await option.is_visible():
                        await option.click()
                        logger.info(f"[GSE Creator] Selected Company: '{company}'")
                        await asyncio.sleep(0.8)
                    else:
                        logger.warning(f"[GSE Creator] Option '{company}' not found in dropdown list!")

            # 4. Fill Category
            cat_inp = active_panel.locator("div[id$='_wo_category'] input").first
            if await cat_inp.is_visible():
                await cat_inp.fill(category)
                await self.page.keyboard.press("Tab")

            # 5. Fill Description (English only)
            desc_inp = active_panel.locator("div[id$='_wo_description'] textarea, textarea:visible").first
            if await desc_inp.is_visible():
                await desc_inp.fill(description)

            # 6. Fill Location
            loc_inp = active_panel.locator("div[id$='_location'] input").first
            if await loc_inp.is_visible():
                await loc_inp.fill(location)
                await self.page.keyboard.press("Tab")

            # 7. Fill Site
            site_inp = active_panel.locator("div[id$='_site'] input").first
            if await site_inp.is_visible():
                await site_inp.fill(site)
                await self.page.keyboard.press("Tab")

            # 8. Fill Priority
            prio_inp = active_panel.locator("div[id$='_priority'] input").first
            if await prio_inp.is_visible():
                await prio_inp.fill(priority)
                await self.page.keyboard.press("Tab")

            # 9. Fill Expenditure
            exp_inp = active_panel.locator("div[id$='_expenditure'] input").first
            if await exp_inp.is_visible():
                await exp_inp.fill(expenditure)
                await self.page.keyboard.press("Tab")

            # 10. Fill GSE (Equipment Code)
            gse_inp = active_panel.locator("div[id$='_ac'] input").first
            await gse_inp.click()
            await gse_inp.fill(gse.strip().upper())
            await self.page.keyboard.press("Tab")
            await asyncio.sleep(0.6)

            # Check if entering GSE triggered a validation popup
            await self.dismiss_any_popups()

            # 11. Locate Save button
            save_btn = self.page.locator("a[role='menuitem']:has-text('Save'):visible, a:has-text('Save'):visible, button:has-text('Save'):visible").first

            # Click Save
            logger.info(f"[GSE Creator] Saving GSE W/O for {gse}...")
            try:
                await save_btn.click(timeout=6000)
            except Exception as save_err:
                logger.warning(f"[GSE Creator] Save click blocked or timed out: {save_err}. Checking for popups...")
                if await self.dismiss_any_popups():
                    await asyncio.sleep(0.5)
                    if await save_btn.is_visible():
                        await save_btn.click(timeout=6000)
                else:
                    raise save_err

            # Smart polling for generated W/O number (up to 10s initial wait, aborts early on growl error)
            wo_inp = active_panel.locator("div[id$='_wo'] input[id$='_input']").first
            wo_val = ""
            growl_err = ""
            for _ in range(50):
                await asyncio.sleep(0.2)
                await self.dismiss_any_popups()
                growl_err = await check_error_banner(self.page)
                if growl_err:
                    logger.error(f"[GSE Creator] eMRO error banner after Save for {gse}: {growl_err}")
                    break
                if await wo_inp.is_visible():
                    wo_val = (await wo_inp.input_value()).strip()
                    if wo_val:
                        break

            # Single safe retry only when W/O number is empty and eMRO did not return an explicit error
            if not wo_val and not growl_err:
                logger.warning(f"[GSE Creator] W/O number empty after 10s for {gse}, retrying Save once...")
                await self.dismiss_any_popups()
                await gse_inp.click()
                await gse_inp.fill(gse.strip().upper())
                await self.page.keyboard.press("Tab")
                await asyncio.sleep(1.5)
                await self.dismiss_any_popups()
                try:
                    await save_btn.click(timeout=8000)
                except Exception:
                    await self.dismiss_any_popups()
                    if await save_btn.is_visible():
                        await save_btn.click(timeout=8000)
                for _ in range(25):
                    await asyncio.sleep(0.2)
                    await self.dismiss_any_popups()
                    growl_err = await check_error_banner(self.page)
                    if growl_err:
                        break
                    if await wo_inp.is_visible():
                        wo_val = (await wo_inp.input_value()).strip()
                        if wo_val:
                            break

            # Extract GSE S/N
            sn_inp = active_panel.locator("div[id$='_ac_sn'] input").first
            sn_val = (await sn_inp.input_value() if await sn_inp.is_visible() else "").strip()

            if wo_val:
                result["success"] = True
                result["wo_number"] = wo_val
                result["sn"] = sn_val
                logger.info(f"[GSE Creator] SUCCESS! W/O: {wo_val} | GSE: {gse} | S/N: {sn_val}")
                await self.capture_live_screen(f"success_{gse}")

                # CLEANUP: Close the completed detail tab so we never accumulate tabs or hit the 9-tab limit!
                try:
                    close_tab_btn = self.page.locator("ul.ui-tabs-nav li.ui-tabs-selected .ui-icon-close, ul.ui-tabview-nav li.ui-tabs-selected .ui-icon-close, li[aria-selected='true'] .ui-icon-close").first
                    if await close_tab_btn.is_visible():
                        logger.info("[GSE Creator] Closing completed tab to keep workspace clean...")
                        await close_tab_btn.click()
                        await asyncio.sleep(1)
                except Exception as tab_err:
                    logger.warning(f"[GSE Creator] Notice closing tab: {tab_err}")
            else:
                result["error"] = (
                    f"eMRO ปฏิเสธการบันทึกใบงาน: {growl_err}"
                    if growl_err
                    else "ไม่ได้รับเลข W/O จากระบบ eMRO หลังบันทึก"
                )
                logger.error(f"[GSE Creator] FAILED to generate W/O for {gse}: {result['error']}")
                await self.capture_live_screen(f"fail_{gse}")
                try:
                    close_tab_btn = self.page.locator("ul.ui-tabs-nav li.ui-tabs-selected .ui-icon-close, ul.ui-tabview-nav li.ui-tabs-selected .ui-icon-close, li[aria-selected='true'] .ui-icon-close").first
                    if await close_tab_btn.is_visible():
                        await close_tab_btn.click()
                        await asyncio.sleep(1)
                        await self.dismiss_any_popups()
                except Exception:
                    pass

        except Exception as e:
            result["error"] = str(e)
            logger.exception(f"[GSE Creator] Exception while creating W/O for {gse}: {e}")
            # CLEANUP: Dismiss popups and close the failed tab so next item isn't blocked!
            try:
                await self.dismiss_any_popups()
                # Close the active tab in eMRO tabview if close icon exists
                close_tab_btn = self.page.locator("ul.ui-tabs-nav li.ui-tabs-selected .ui-icon-close, ul.ui-tabview-nav li.ui-tabs-selected .ui-icon-close, li[aria-selected='true'] .ui-icon-close").first
                if await close_tab_btn.is_visible():
                    logger.info("[GSE Creator] Closing failed tab to reset workspace...")
                    await close_tab_btn.click()
                    await asyncio.sleep(1.5)
                    await self.dismiss_any_popups()
            except Exception as clean_err:
                logger.warning(f"[GSE Creator] Cleanup error: {clean_err}")

        return result

    async def create_batch_wo(
        self,
        items: List[Dict],
        on_progress: Optional[Callable[[int, int, Dict], None]] = None,
        should_stop: Optional[Callable[[], bool]] = None,
    ) -> List[Dict]:
        """
        Creates multiple GSE Work Orders in batch.
        items: list of dicts with keys: {'gse': str, 'description': str, 'priority': 'SCHED' (optional)}
        """
        results = []
        total = len(items)
        logger.info(f"[GSE Creator] Starting batch creation for {total} items...")

        await self.ensure_logged_in()

        for idx, item in enumerate(items):
            if should_stop and should_stop():
                logger.warning(f"[GSE Creator] Batch cancelled by user before item {idx + 1}/{total}.")
                break

            gse = item.get("gse", "")
            desc = item.get("description", "PM")
            prio = item.get("priority", "SCHED")

            logger.info(f"[GSE Creator] Processing ({idx+1}/{total}): GSE={gse} | DESC={desc} | PRIO={prio}")
            res = await self.create_single_wo(gse=gse, description=desc, priority=prio)
            results.append(res)

            if on_progress:
                try:
                    on_progress(idx + 1, total, res)
                except Exception as cb_err:
                    logger.warning(f"[GSE Creator] Progress callback error: {cb_err}")

            if should_stop and should_stop():
                logger.warning(f"[GSE Creator] Batch cancelled by user after item {idx + 1}/{total}.")
                break

            # Small pause between creations to let eMRO session settle
            await asyncio.sleep(2)

        return results

    @staticmethod
    def sync_to_google_sheet(results: List[Dict]) -> bool:
        """Sends created PM W/O records strictly to Monthly PM Tracking Sheet."""
        from dotenv import load_dotenv
        load_dotenv(Path(__file__).resolve().parent.parent / ".env", override=True)
        url = os.getenv("APPS_SCRIPT_URL", Config.APPS_SCRIPT_URL)
        if not url:
            logger.warning("[GSE Creator] APPS_SCRIPT_URL not configured.")
            return False

        # Rule: Only PM / Scheduled work orders go to the monthly PM tracking sheet
        pm_items = [r for r in results if (r.get("priority") or "").upper() in ("SCHED", "PM")]
        if not pm_items:
            logger.info("[GSE Creator] No PM items to sync to Monthly PM Tracking Sheet. (CM is logged separately)")
            return True

        try:
            target_id = os.getenv("SPREADSHEET_ID", Config.SPREADSHEET_ID)
            payload = {
                "action": "append_gse_wo",
                "target_spreadsheet_id": target_id,
                "items": pm_items
            }
            logger.info(f"[GSE Creator] Syncing {len(pm_items)} PM items to Monthly Tracking Sheet ({target_id})...")
            resp = requests.post(url, json=payload, timeout=35)
            if resp.status_code == 200:
                logger.info("[GSE Creator] Monthly PM Tracking Sheet sync completed successfully!")
                return True
            else:
                logger.error(f"[GSE Creator] PM Sheet sync returned status {resp.status_code}: {resp.text}")
                return False
        except Exception as e:
            logger.exception(f"[GSE Creator] Error syncing PM items to Google Sheets: {e}")
            return False

    @staticmethod
    def log_to_google_sheet(results: List[Dict]) -> bool:
        """Sends created W/O records (excluding PM) to Master Audit Log Sheet."""
        from dotenv import load_dotenv
        load_dotenv(Path(__file__).resolve().parent.parent / ".env", override=True)
        url = os.getenv("LOG_APPS_SCRIPT_URL", Config.LOG_APPS_SCRIPT_URL) or os.getenv("APPS_SCRIPT_URL", Config.APPS_SCRIPT_URL)
        if not url:
            logger.warning("[GSE Creator] LOG_APPS_SCRIPT_URL not configured.")
            return False

        # Also persist to local history file (dedup, locked, atomic)
        try:
            from scraper.history_store import append_history
            append_history(results)
        except Exception as e:
            logger.exception(f"[GSE Creator] Failed to save local W/O history: {e}")

        # Rule: Exclude PM / Scheduled work orders from sheet บันทึกข้อมูล W/O (Master Log Sheet is strictly for CM/Unscheduled)
        cm_items = [r for r in results if (r.get("priority") or "").upper() not in ("SCHED", "PM")]
        if not cm_items:
            logger.info("[GSE Creator] No CM items to send to Master Log Sheet (PM items excluded from บันทึกข้อมูล W/O).")
            return True

        try:
            log_id = os.getenv("LOG_SPREADSHEET_ID", Config.LOG_SPREADSHEET_ID)
            payload = {
                "action": "append_wo_log",
                "target_spreadsheet_id": log_id,
                "items": cm_items
            }
            logger.info(f"[GSE Creator] Logging {len(cm_items)} W/O records to Master Log Sheet ({log_id})...")
            resp = requests.post(url, json=payload, timeout=35)
            if resp.status_code == 200:
                logger.info("[GSE Creator] Master W/O Log Sheet sync completed successfully!")
                return True
            else:
                logger.error(f"[GSE Creator] Master Log sync returned status {resp.status_code}: {resp.text}")
                return False
        except Exception as e:
            logger.exception(f"[GSE Creator] Error logging to Master Log Sheet: {e}")
            return False

    @staticmethod
    def init_log_sheet_headers() -> bool:
        """Initializes header columns and styling in Master Log Sheet."""
        from dotenv import load_dotenv
        load_dotenv(Path(__file__).resolve().parent.parent / ".env", override=True)
        url = os.getenv("LOG_APPS_SCRIPT_URL", Config.LOG_APPS_SCRIPT_URL) or os.getenv("APPS_SCRIPT_URL", Config.APPS_SCRIPT_URL)
        if not url:
            return False
        try:
            log_id = os.getenv("LOG_SPREADSHEET_ID", Config.LOG_SPREADSHEET_ID)
            payload = {
                "action": "init_wo_log_headers",
                "target_spreadsheet_id": log_id
            }
            logger.info(f"[GSE Creator] Initializing headers on Master Log Sheet ({log_id})...")
            resp = requests.post(url, json=payload, timeout=35)
            return resp.status_code == 200
        except Exception as e:
            logger.exception(f"[GSE Creator] Error initializing log sheet headers: {e}")
            return False
