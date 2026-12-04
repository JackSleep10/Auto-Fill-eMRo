"""eMRO browser session: login (password + TOTP 2FA), domain failover, popup handling.

Delegates shared login/2FA/popup automation to `scraper.emro_auth`.
"""
import logging
import sys
from pathlib import Path
from typing import Optional
from urllib.parse import urlparse

from playwright.async_api import async_playwright, BrowserContext, Page

ROOT_DIR = Path(__file__).resolve().parent.parent.parent
if str(ROOT_DIR) not in sys.path:
    sys.path.insert(0, str(ROOT_DIR))

from inventory.config import Config
from scraper.config import Config as RootConfig
from scraper.emro_auth import check_error_banner, dismiss_any_popups, login_emro_page

logger = logging.getLogger("EmroSession")


class EmroSession:
    def __init__(self, user: Optional[str] = None, headless: Optional[bool] = None):
        self.user = (user or Config.INVENTORY_USER).strip().upper()
        self.headless = Config.HEADLESS if headless is None else headless
        self.playwright = None
        self.context: Optional[BrowserContext] = None
        self.page: Optional[Page] = None
        self.logged_in = False

    def is_alive(self) -> bool:
        try:
            return bool(self.context and self.page and not self.page.is_closed())
        except Exception:
            return False

    async def start(self):
        session_dir = Config.SESSION_DIR / self.user
        session_dir.mkdir(parents=True, exist_ok=True)
        Config.DOWNLOAD_DIR.mkdir(parents=True, exist_ok=True)
        Config.SCREENSHOTS_DIR.mkdir(parents=True, exist_ok=True)
        self.playwright = await async_playwright().start()
        self.context = await self.playwright.chromium.launch_persistent_context(
            user_data_dir=str(session_dir),
            headless=self.headless,
            accept_downloads=True,
            downloads_path=str(Config.DOWNLOAD_DIR),
            viewport={"width": 1440, "height": 900},
        )
        self.page = self.context.pages[0] if self.context.pages else await self.context.new_page()
        self.page.set_default_timeout(30000)

    async def close(self):
        try:
            if self.context:
                await self.context.close()
            if self.playwright:
                await self.playwright.stop()
        except Exception as e:
            logger.warning(f"close: {e}")
        self.context = self.page = self.playwright = None
        self.logged_in = False

    async def screenshot(self, name: str):
        try:
            path = Config.SCREENSHOTS_DIR / f"{name}.png"
            await self.page.screenshot(path=str(path), full_page=False)
            return path
        except Exception:
            return None

    async def _fav_visible(self) -> bool:
        try:
            return await self.page.locator(':text("Favorites")').first.is_visible()
        except Exception:
            return False

    async def _raise_if_error(self, stage: str):
        txt = await check_error_banner(self.page)
        if txt:
            raise RuntimeError(f"eMRO {stage} rejected for {self.user}: {txt}")

    async def ensure_logged_in(self) -> bool:
        if not self.is_alive():
            await self.start()

        cred = Config.credentials(self.user)
        if not cred["totp_secret"]:
            raise ValueError(f"บัญชี {self.user} ไม่มี TOTP secret ใน .env")

        urls = RootConfig.get_emro_urls()
        active_host = (urlparse(urls[0]).hostname or "").lower()
        curr_url = (self.page.url or "").lower() if self.page else ""

        if self.logged_in and active_host in curr_url and await self._fav_visible():
            return True

        await login_emro_page(
            page=self.page,
            user_upper=self.user,
            password=cred["password"],
            totp_secret=cred["totp_secret"],
            target_urls=urls,
            screenshots_dir=Config.SCREENSHOTS_DIR,
            on_capture=None,
            log_prefix="[Inventory Auth]",
        )
        self.logged_in = True
        return True

    async def dismiss_popups(self) -> bool:
        """1) click X  2) tick NO + Submit  3) OK/Yes/Close  4) clear overlay."""
        return await dismiss_any_popups(self.page, log_prefix="[Inventory Auth]")
