"""Shared eMRO Playwright authentication and popup dismissal utilities."""
import asyncio
import logging
from pathlib import Path
from typing import Awaitable, Callable, List, Optional

import pyotp
from playwright.async_api import Page

logger = logging.getLogger("EmroAuth")

FAV_SELECTOR = ':text("Favorites")'
MFA_DIALOG_SELECTOR = "#mainForm\\:MFADlg"
SUBMIT_BTN_SELECTOR = '#mainForm\\:j_idt169, button:has-text("Submit")'
ERROR_SELECTOR = ".ui-messages-error, .ui-growl-message, .ui-message-error, .ui-messages-error-detail"


async def check_error_banner(page: Page) -> str:
    """Returns trimmed visible PrimeFaces error/growl message text, or empty string."""
    try:
        err_loc = page.locator(ERROR_SELECTOR).first
        if await err_loc.is_visible():
            return (await err_loc.inner_text()).strip()
    except Exception:
        pass
    return ""


async def dismiss_any_popups(page: Page, log_prefix: str = "[eMRO Auth]") -> bool:
    """
    Checks for and dismisses any eMRO dialogs, confirmation alerts, or blocking modals.
    1. Click Close 'X' button first.
    2. Tick 'NO' checkbox/radio if present and click 'Submit'.
    3. Fallback to OK, Yes, Close, Confirm buttons or Escape.
    4. Clear lingering PrimeFaces modal overlays.
    """
    dismissed = False
    try:
        dialogs = page.locator(
            "div.ui-dialog:visible, div[role='dialog']:visible, div[role='alertdialog']:visible"
        )
        count = await dialogs.count()
        for i in range(count):
            dlg = dialogs.nth(i)
            if not await dlg.is_visible():
                continue

            dlg_text = ""
            try:
                dlg_text = (await dlg.inner_text()).strip().replace("\n", " ")
            except Exception:
                pass
            logger.warning(f"{log_prefix} Detected popup dialog: '{dlg_text[:120]}'")

            close_x = dlg.locator(
                "a.ui-dialog-titlebar-close, .ui-dialog-titlebar-close, .ui-icon-closethick, "
                "[class*='titlebar-close'], [class*='dialog-close'], [aria-label*='Close' i], "
                "button.ui-dialog-titlebar-close, .ui-dialog-titlebar-icon, span.ui-icon-close"
            ).first
            if await close_x.is_visible():
                logger.info(f"{log_prefix} Found close 'X' button on popup. Clicking to dismiss...")
                await close_x.click()
                await asyncio.sleep(1)
                dismissed = True
                continue

            no_opts = dlg.locator(
                "div.ui-radiobutton:has-text('NO'), div.ui-radiobutton:has-text('No'), "
                "div.ui-selectbooleancheckbox:has-text('NO'), div.ui-selectbooleancheckbox:has-text('No'), "
                "label:text-is('NO'), label:text-is('No'), label:has-text('NO'), label:has-text('No'), "
                "td:has-text('NO') input, td:has-text('No') input, "
                "input[type='radio'][value*='N' i], input[type='checkbox'][value*='N' i], "
                ":text-matches('^\\s*NO\\s*$', 'i'), :text-matches('\\bNO\\b', 'i')"
            )
            if await no_opts.count() > 0:
                no_opt = no_opts.first
                if await no_opt.is_visible():
                    logger.info(f"{log_prefix} Found 'NO' checkbox/radio option. Ticking 'NO'...")
                    await no_opt.click()
                    await asyncio.sleep(0.5)

            submit_btn = dlg.locator(
                "button:has-text('Submit'), a:has-text('Submit'), "
                "button:has-text('SUBMIT'), a:has-text('SUBMIT'), "
                "input[type='submit'][value*='Submit' i], "
                "button:has-text('Confirm'), a:has-text('Confirm')"
            ).first
            if await submit_btn.is_visible():
                logger.info(f"{log_prefix} Clicking 'Submit' button on popup")
                await submit_btn.click()
                await asyncio.sleep(1)
                dismissed = True
                continue

            btn = dlg.locator(
                "button:has-text('OK'), button:has-text('Yes'), button:has-text('Close'), "
                "button:has-text('ตกลง'), button:has-text('ปิด'), a:has-text('Close')"
            ).first
            if await btn.is_visible():
                logger.info(f"{log_prefix} Dismissing dialog via fallback button")
                await btn.click()
                await asyncio.sleep(1)
                dismissed = True
            else:
                await page.keyboard.press("Escape")
                await asyncio.sleep(0.5)
                dismissed = True

        overlay = page.locator("div.ui-widget-overlay:visible").first
        if await overlay.is_visible():
            logger.warning(f"{log_prefix} Modal overlay still visible. Attempting to close/clear...")
            any_close = page.locator(
                "a.ui-dialog-titlebar-close:visible, .ui-dialog-titlebar-close:visible, "
                ".ui-icon-closethick:visible, button.ui-dialog-titlebar-close:visible"
            ).first
            if await any_close.is_visible():
                await any_close.click()
                await asyncio.sleep(1)
            else:
                await page.keyboard.press("Escape")
                await asyncio.sleep(0.5)

            try:
                await page.evaluate(
                    "() => { document.querySelectorAll('.ui-widget-overlay').forEach(el => el.remove()); }"
                )
            except Exception:
                pass
    except Exception as e:
        logger.warning(f"{log_prefix} Exception while checking popups: {e}")

    return dismissed


class EmroCredentialError(RuntimeError):
    """Raised when eMRO explicitly rejects credentials or 2FA code (must not retry across mirrors)."""


async def _attempt_login_on_mirror(
    page: Page,
    target_url: str,
    user_upper: str,
    password: str,
    totp_secret: str,
    submit_wait_steps: int,
    on_capture: Optional[Callable[[str], Awaitable[None]]] = None,
    log_prefix: str = "[eMRO Auth]",
) -> Optional[str]:
    """
    Attempts full login + 2FA + dashboard confirmation on a single eMRO mirror.
    Returns None on success, or an error summary string if the mirror failed/hung.
    Raises EmroCredentialError / ValueError immediately on explicit credential/2FA rejection.
    """
    logger.info(f"{log_prefix} Navigating to {target_url} (Target User: {user_upper})...")
    try:
        goto_resp = await page.goto(target_url, wait_until="load", timeout=30000)
        await asyncio.sleep(2)

        page_title = (await page.title()) or ""
        status_code = goto_resp.status if goto_resp else 200
        is_server_error = status_code >= 500
        if not is_server_error:
            try:
                body_text = (await page.inner_text("body", timeout=1500)) or ""
                if (
                    "Bad gateway" in body_text
                    or "Error code 502" in body_text
                    or "Host Error" in body_text
                    or "502 Bad Gateway" in page_title
                ):
                    is_server_error = True
            except Exception:
                pass

        if is_server_error:
            return f"HTTP {status_code} Bad Gateway"
    except Exception as e:
        return str(e)

    logger.info(f"{log_prefix} Connected cleanly to eMRO mirror: {target_url}")

    fav_locator = page.locator(FAV_SELECTOR).first
    mfa_dlg = page.locator(MFA_DIALOG_SELECTOR)
    submit_btn = page.locator(SUBMIT_BTN_SELECTOR).first

    if not await submit_btn.is_visible() and not await mfa_dlg.is_visible():
        if await fav_locator.is_visible():
            logger.info(f"{log_prefix} Already logged in and on dashboard as {user_upper}.")
            return None

    try:
        cookie_agree = page.locator('button:has-text("I agree")').first
        if await cookie_agree.is_visible():
            await cookie_agree.click(timeout=2000)
            await asyncio.sleep(0.3)
    except Exception:
        pass

    if await submit_btn.is_visible():
        logger.info(f"{log_prefix} Login page detected. Authenticating as {user_upper}...")
        user_input = page.locator("input[name*='user' i], input[id*='user' i], input[type='text']:visible").first
        if await user_input.is_visible():
            await user_input.fill("")
            await user_input.fill(user_upper)

        pass_input = page.locator('input[type="password"]').first
        if await pass_input.is_visible():
            if password:
                await pass_input.fill("")
                await pass_input.fill(password)
            else:
                for _ in range(10):
                    if await pass_input.input_value():
                        break
                    await asyncio.sleep(0.5)

        await submit_btn.click()
        wait_secs = int(submit_wait_steps * 0.5)
        logger.info(f"{log_prefix} Clicked Submit on {target_url}. Waiting up to {wait_secs}s for 2FA or dashboard...")
        if on_capture:
            await on_capture("login_submit")

        for _ in range(submit_wait_steps):
            await asyncio.sleep(0.5)
            err_txt = await check_error_banner(page)
            if err_txt:
                raise EmroCredentialError(f"eMRO login rejected for {user_upper}: {err_txt}")
            if await mfa_dlg.is_visible():
                logger.info(f"{log_prefix} 2FA dialog detected for {user_upper}.")
                break
            if await fav_locator.is_visible():
                logger.info(f"{log_prefix} Dashboard visible directly for {user_upper}.")
                break

    async def _submit_2fa_if_needed():
        if not await mfa_dlg.is_visible():
            return
        if not totp_secret:
            raise ValueError(f"User {user_upper} has no TOTP 2FA secret configured.")
        logger.info(f"{log_prefix} 2FA required for user {user_upper}. Generating TOTP code...")
        code = pyotp.TOTP(totp_secret).now()
        c1 = page.locator("#mainForm\\:code1_input")
        await c1.wait_for(state="visible", timeout=10000)
        await c1.click()
        for digit in code:
            await page.keyboard.press(digit)
            await asyncio.sleep(0.12)
        for i in range(1, 7):
            await page.evaluate(
                f'() => {{ const h = document.getElementById("mainForm:code{i}_hinput"); if (h) h.value = "{code[i-1]}"; }}'
            )
        verify_btn = page.locator('#mainForm\\:j_idt163, button:has-text("Verify"), button:has-text("Submit")').first
        await verify_btn.click()
        logger.info(f"{log_prefix} Submitted 2FA TOTP code. Waiting up to 30s for dashboard...")
        if on_capture:
            await on_capture("login_2fa_submitted")

        for _ in range(60):
            await asyncio.sleep(0.5)
            err_txt = await check_error_banner(page)
            if err_txt:
                raise EmroCredentialError(f"eMRO 2FA verification rejected for {user_upper}: {err_txt}")
            if await fav_locator.is_visible():
                break

    await _submit_2fa_if_needed()

    is_logged_in = False
    for _ in range(12):
        if await fav_locator.is_visible():
            is_logged_in = True
            break
        if await mfa_dlg.is_visible():
            logger.info(f"{log_prefix} Late 2FA dialog detected for {user_upper}. Submitting TOTP...")
            await _submit_2fa_if_needed()
            if await fav_locator.is_visible():
                is_logged_in = True
                break
        await asyncio.sleep(0.5)

    if not is_logged_in:
        await dismiss_any_popups(page, log_prefix=log_prefix)
        if await fav_locator.is_visible():
            is_logged_in = True

    if not is_logged_in:
        err_detail = await check_error_banner(page)
        if err_detail:
            raise EmroCredentialError(f"เข้าสู่ระบบ eMRO ในชื่อ {user_upper} ไม่สำเร็จ: {err_detail}")
        return f"ไม่พบหน้า Dashboard (Favorites) หลังเข้าสู่ระบบบน {target_url}"

    return None


async def login_emro_page(
    page: Page,
    user_upper: str,
    password: str,
    totp_secret: str,
    target_urls: List[str],
    screenshots_dir: Path,
    on_capture: Optional[Callable[[str], Awaitable[None]]] = None,
    log_prefix: str = "[eMRO Auth]",
) -> bool:
    """
    Navigates through eMRO mirrors cleanly, retrying on network errors, 5xx responses,
    or post-Submit hangs (clearing cookies before each fallback mirror).
    Raises immediately on explicit credential/2FA rejection.
    """
    clean_urls = [u for u in target_urls if u]
    last_error = "No eMRO URLs configured"

    for idx, target_url in enumerate(clean_urls):
        has_fallback = idx < len(clean_urls) - 1
        submit_steps = 40 if has_fallback else 70

        err = await _attempt_login_on_mirror(
            page=page,
            target_url=target_url,
            user_upper=user_upper,
            password=password,
            totp_secret=totp_secret,
            submit_wait_steps=submit_steps,
            on_capture=on_capture,
            log_prefix=log_prefix,
        )
        if err is None:
            await dismiss_any_popups(page, log_prefix=log_prefix)
            logger.info(f"{log_prefix} Successfully logged in to eMRO ({target_url}) as {user_upper}.")
            return True

        last_error = err
        if has_fallback:
            logger.warning(
                f"{log_prefix} Mirror {target_url} failed/hung ({err}). "
                f"Clearing session cookies and failing over to next mirror..."
            )
            try:
                if page.context:
                    await page.context.clear_cookies()
            except Exception:
                pass

    try:
        screenshots_dir.mkdir(parents=True, exist_ok=True)
        await page.screenshot(path=str(screenshots_dir / f"login_failure_{user_upper}.png"))
    except Exception:
        pass
    raise RuntimeError(
        f"เข้าสู่ระบบ eMRO ในชื่อ {user_upper} ไม่สำเร็จ ({last_error}) กรุณาตรวจสอบสถานะระบบ eMRO"
    )
