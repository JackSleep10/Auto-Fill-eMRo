"""Unit tests for Google Sheet sync separation (PM vs CM) and Online Links sync action."""
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from scraper import history_store as hs  # noqa: E402
from scraper.config import Config  # noqa: E402
from scraper.gse_wo_creator import GSEWorkOrderCreator  # noqa: E402
from scraper.sheet_url_sync import sync_online_url_to_sheet  # noqa: E402


class TestSheetSync(unittest.TestCase):
    def setUp(self):
        self.tmp_dir = tempfile.TemporaryDirectory()
        self.orig_history_file = hs.HISTORY_FILE
        hs.HISTORY_FILE = Path(self.tmp_dir.name) / "work_order_history.json"

    def tearDown(self):
        hs.HISTORY_FILE = self.orig_history_file
        self.tmp_dir.cleanup()

    def test_log_to_google_sheet_excludes_pm(self):
        pm_items = [
            {"success": True, "wo_number": "1001", "gse": "TLM-01", "priority": "SCHED", "description": "PM OCT"},
            {"success": True, "wo_number": "1002", "gse": "TLM-02", "priority": "PM", "description": "PM NOV"},
        ]
        with patch("requests.post") as mock_post:
            res = GSEWorkOrderCreator.log_to_google_sheet(pm_items)
            self.assertTrue(res)
            mock_post.assert_not_called()

    def test_log_to_google_sheet_sends_only_cm(self):
        mixed_items = [
            {"success": True, "wo_number": "1001", "gse": "TLM-01", "priority": "SCHED", "description": "PM OCT"},
            {"success": True, "wo_number": "2001", "gse": "TLM-03", "priority": "UNSCHED", "description": "ENGINE ISSUE"},
        ]
        with patch("requests.post") as mock_post:
            mock_post.return_value.status_code = 200
            res = GSEWorkOrderCreator.log_to_google_sheet(mixed_items)
            self.assertTrue(res)
            self.assertEqual(mock_post.call_count, 1)
            payload = mock_post.call_args[1]["json"]
            self.assertEqual(payload["action"], "append_wo_log")
            self.assertEqual(len(payload["items"]), 1)
            self.assertEqual(payload["items"][0]["wo_number"], "2001")
            self.assertEqual(payload["items"][0]["priority"], "UNSCHED")

    def test_sync_to_google_sheet_sends_only_pm(self):
        mixed_items = [
            {"success": True, "wo_number": "1001", "gse": "TLM-01", "priority": "SCHED", "description": "PM OCT"},
            {"success": True, "wo_number": "2001", "gse": "TLM-03", "priority": "UNSCHED", "description": "ENGINE ISSUE"},
        ]
        with patch("requests.post") as mock_post:
            mock_post.return_value.status_code = 200
            res = GSEWorkOrderCreator.sync_to_google_sheet(mixed_items)
            self.assertTrue(res)
            self.assertEqual(mock_post.call_count, 1)
            payload = mock_post.call_args[1]["json"]
            self.assertEqual(payload["action"], "append_gse_wo")
            self.assertEqual(len(payload["items"]), 1)
            self.assertEqual(payload["items"][0]["wo_number"], "1001")

    def test_sync_online_url_uses_update_online_links_action(self):
        with patch.object(Config, "APPS_SCRIPT_URL", "https://example.invalid/exec"):
            with patch("scraper.sheet_url_sync.requests.post") as mock_post:
                mock_post.return_value.status_code = 200
                ok = sync_online_url_to_sheet("https://demo.trycloudflare.com", lan_ip="10.0.0.5")
                self.assertTrue(ok)
                payload = mock_post.call_args[1]["json"]
                self.assertEqual(payload["action"], "update_online_links")
                self.assertGreaterEqual(len(payload["rows"]), 3)


if __name__ == "__main__":
    unittest.main()
