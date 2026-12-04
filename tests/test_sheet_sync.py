"""Unit tests for Online Links sync action and removal of Google Sheet W/O writes."""
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import web_app  # noqa: E402
from scraper.config import Config  # noqa: E402
from scraper.gse_wo_creator import GSEWorkOrderCreator  # noqa: E402
from scraper.sheet_url_sync import sync_online_url_to_sheet  # noqa: E402


class TestSheetSync(unittest.TestCase):
    def test_wo_google_sheet_writers_removed(self):
        self.assertFalse(hasattr(GSEWorkOrderCreator, "sync_to_google_sheet"))
        self.assertFalse(hasattr(GSEWorkOrderCreator, "log_to_google_sheet"))
        self.assertFalse(hasattr(GSEWorkOrderCreator, "init_log_sheet_headers"))

        client = web_app.app.test_client()
        with client.session_transaction() as sess:
            sess["logged_in"] = True
            sess["user"] = "TL248006"
        self.assertEqual(client.post("/api/sync-sheets").status_code, 404)
        self.assertEqual(client.post("/api/init-log-sheet").status_code, 404)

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
