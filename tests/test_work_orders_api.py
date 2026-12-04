"""Unit tests for Work Orders API (CM vs PM formatting, batch lock/cancel, unlinked user guard)."""
import asyncio
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import AsyncMock, MagicMock, patch

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import web_app  # noqa: E402
from scraper import emro_auth  # noqa: E402
from scraper.config import Config  # noqa: E402
from services import batch_service  # noqa: E402
from services.master_service import format_pm_description  # noqa: E402


class TestWorkOrdersAPI(unittest.TestCase):
    def setUp(self):
        self.orig_batch_state = {
            k: (list(v) if isinstance(v, list) else v)
            for k, v in batch_service.BATCH_STATE.items()
        }
        batch_service._BATCH_CANCEL.clear()
        batch_service.BATCH_STATE["is_running"] = False
        batch_service.BATCH_STATE["cancel_requested"] = False
        self.client = web_app.app.test_client()

    def tearDown(self):
        batch_service._BATCH_CANCEL.clear()
        batch_service.BATCH_STATE.clear()
        batch_service.BATCH_STATE.update(self.orig_batch_state)

    def _login(self, user="TL248006"):
        with self.client.session_transaction() as sess:
            sess["logged_in"] = True
            sess["user"] = user

    def test_format_pm_description(self):
        self.assertEqual(format_pm_description("A"), "PM A")
        self.assertEqual(format_pm_description("PMB"), "PM B")
        self.assertEqual(format_pm_description("oct"), "PM OCT")
        self.assertEqual(format_pm_description("PMOCT"), "PM OCT")
        self.assertEqual(format_pm_description("HYDRAULIC LEAK"), "HYDRAULIC LEAK")

    def test_create_single_cm_keeps_raw_description(self):
        self._login("TL248006")
        captured = {}

        class FakeCreator:
            async def ensure_logged_in(self, user=None):
                return True

            async def create_single_wo(self, gse, description, priority="SCHED", user=None):
                captured["gse"] = gse
                captured["description"] = description
                captured["priority"] = priority
                return {
                    "success": True,
                    "wo_number": "99001",
                    "gse": gse,
                    "sn": "SN-1",
                    "priority": priority,
                    "description": description,
                    "user": user,
                }

        class FakeWorker:
            def __init__(self):
                import threading
                self.lock = threading.Lock()

            def get_creator(self):
                return FakeCreator()

            def run_coro(self, coro, timeout=120):
                import asyncio
                return asyncio.run(coro)

        with patch.object(Config, "has_emro_account", return_value=True):
            with patch.object(batch_service, "get_user_worker", return_value=FakeWorker()):
                with patch("requests.post") as mock_post:
                    with patch.object(batch_service, "append_history") as mock_hist:
                        r = self.client.post(
                            "/api/create-single",
                            json={"gse": "TLM-TB-001", "description": "OCT", "priority": "UNSCHED"},
                        )
                        self.assertEqual(r.status_code, 200)
                        # CM ("UNSCHED") must NOT rewrite "OCT" to "PM OCT"
                        self.assertEqual(captured["description"], "OCT")
                        self.assertEqual(captured["priority"], "UNSCHED")
                        mock_post.assert_not_called()
                        mock_hist.assert_called_once()

    def test_start_batch_conflict_when_already_running_and_stop_batch(self):
        self._login("TL248006")
        batch_service.BATCH_STATE["is_running"] = True
        with patch.object(Config, "has_emro_account", return_value=True):
            r = self.client.post(
                "/api/start-batch",
                json={"items": [{"gse": "TLM-TB-001", "description": "PM A", "priority": "SCHED"}]},
            )
            self.assertEqual(r.status_code, 409)

        r_stop = self.client.post("/api/stop-batch")
        self.assertEqual(r_stop.status_code, 200)
        self.assertTrue(batch_service._BATCH_CANCEL.is_set())
        self.assertTrue(r_stop.get_json()["state"]["cancel_requested"])

    def test_start_batch_cm_preserves_raw_descriptions(self):
        self._login("TL248006")
        captured = {}

        def _fake_thread(target, args, name=None, daemon=None):
            captured["items"] = args[0]

            class _Noop:
                def start(self):
                    return None

            return _Noop()

        with patch.object(Config, "has_emro_account", return_value=True):
            with patch("services.batch_service.threading.Thread", side_effect=_fake_thread):
                r = self.client.post(
                    "/api/start-batch",
                    json={
                        "items": [
                            {"gse": "TLM-CB-001", "description": "CAN'T START", "priority": "UNSCHED"},
                            {"gse": "TLM-TB-048", "description": "OCT", "priority": "CM"},
                        ]
                    },
                )
        self.assertEqual(r.status_code, 200)
        self.assertEqual(len(captured["items"]), 2)
        self.assertEqual(captured["items"][0]["priority"], "UNSCHED")
        self.assertEqual(captured["items"][0]["description"], "CAN'T START")
        self.assertEqual(captured["items"][1]["priority"], "UNSCHED")
        self.assertEqual(captured["items"][1]["description"], "OCT")

    def test_unlinked_user_rejected_with_403(self):
        self._login("TL186205")
        with patch.object(Config, "has_emro_account", return_value=False):
            r = self.client.post(
                "/api/create-single",
                json={"gse": "TLM-TB-001", "description": "TEST", "priority": "UNSCHED"},
            )
            self.assertEqual(r.status_code, 403)

    def test_emro_url_switcher_and_whitelist(self):
        self._login("TL248006")
        tmp = tempfile.TemporaryDirectory()
        orig_file = Config.EMRO_SERVER_FILE
        Config.EMRO_SERVER_FILE = Path(tmp.name) / "emro_server.json"
        try:
            r_get = self.client.get("/api/emro-url")
            self.assertEqual(r_get.status_code, 200)
            payload = r_get.get_json()
            hosts = [o["host"] for o in payload["options"]]
            self.assertIn("emro.lionairthai.com", hosts)
            self.assertIn("emro.malindoair.com", hosts)
            self.assertIn("emro.lionair.com", hosts)

            # Switch using trailing /emro/ form -> normalized cleanly
            with patch("routes.auth.reset_user_worker"):
                r_post = self.client.post(
                    "/api/emro-url",
                    json={"url": "https://emro.malindoair.com/emro/"},
                )
            self.assertEqual(r_post.status_code, 200)
            self.assertEqual(
                r_post.get_json()["active_url"],
                "https://emro.malindoair.com/emro/Home.trax",
            )
            self.assertEqual(
                Config.get_emro_urls()[0],
                "https://emro.malindoair.com/emro/Home.trax",
            )

            # Unlisted URL rejected with 400
            r_bad = self.client.post(
                "/api/emro-url",
                json={"url": "https://evil.example/emro/Home.trax"},
            )
            self.assertEqual(r_bad.status_code, 400)
        finally:
            Config.EMRO_SERVER_FILE = orig_file
            tmp.cleanup()

    def test_login_emro_page_fails_over_on_hang_but_stops_on_credential_error(self):
        fake_ctx = MagicMock()
        fake_ctx.clear_cookies = AsyncMock()
        fake_page = MagicMock()
        fake_page.context = fake_ctx
        fake_page.screenshot = AsyncMock()

        calls = []

        async def _mock_attempt(**kwargs):
            calls.append(kwargs["target_url"])
            if len(calls) == 1:
                return "ไม่พบหน้า Dashboard (Favorites)"
            return None

        with tempfile.TemporaryDirectory() as tmp:
            with patch.object(emro_auth, "_attempt_login_on_mirror", side_effect=_mock_attempt):
                with patch.object(emro_auth, "dismiss_any_popups", AsyncMock(return_value=False)):
                    ok = asyncio.run(
                        emro_auth.login_emro_page(
                            page=fake_page,
                            user_upper="TL248006",
                            password="pw",
                            totp_secret="SECRET",
                            target_urls=[
                                "https://emro.lionairthai.com/emro/Home.trax",
                                "https://emro.malindoair.com/emro/Home.trax",
                            ],
                            screenshots_dir=Path(tmp),
                        )
                    )
            self.assertTrue(ok)
            self.assertEqual(
                calls,
                [
                    "https://emro.lionairthai.com/emro/Home.trax",
                    "https://emro.malindoair.com/emro/Home.trax",
                ],
            )
            fake_ctx.clear_cookies.assert_awaited_once()

            # Explicit credential rejection must raise immediately without hitting mirror #2
            calls.clear()

            async def _bad_cred(**kwargs):
                calls.append(kwargs["target_url"])
                raise emro_auth.EmroCredentialError("Invalid password")

            with patch.object(emro_auth, "_attempt_login_on_mirror", side_effect=_bad_cred):
                with self.assertRaises(emro_auth.EmroCredentialError):
                    asyncio.run(
                        emro_auth.login_emro_page(
                            page=fake_page,
                            user_upper="TL248006",
                            password="wrong",
                            totp_secret="SECRET",
                            target_urls=[
                                "https://emro.lionairthai.com/emro/Home.trax",
                                "https://emro.malindoair.com/emro/Home.trax",
                            ],
                            screenshots_dir=Path(tmp),
                        )
                    )
            self.assertEqual(calls, ["https://emro.lionairthai.com/emro/Home.trax"])


if __name__ == "__main__":
    unittest.main()
