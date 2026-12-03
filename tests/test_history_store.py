"""Unit tests for scraper.history_store (dedup, concurrency, corrupt-file protection)."""
import json
import sys
import tempfile
import threading
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from scraper import history_store as hs  # noqa: E402


def _rec(n):
    return {"success": True, "wo_number": str(n), "gse": "TLM-X", "priority": "UNSCHED"}


class TestHistoryStore(unittest.TestCase):
    def setUp(self):
        self.tmp_dir = tempfile.TemporaryDirectory()
        self.orig_history_file = hs.HISTORY_FILE
        hs.HISTORY_FILE = Path(self.tmp_dir.name) / "work_order_history.json"

    def tearDown(self):
        hs.HISTORY_FILE = self.orig_history_file
        self.tmp_dir.cleanup()

    def test_dedup(self):
        self.assertEqual(hs.append_history([_rec(1)]), 1)
        self.assertEqual(hs.append_history([_rec(1)]), 0)
        self.assertEqual(len(hs.load_history()), 1)

    def test_skip_failed(self):
        self.assertEqual(hs.append_history([{"success": False, "wo_number": "", "error": "x"}]), 0)

    def test_concurrent_writers(self):
        threads = [threading.Thread(target=hs.append_history, args=([_rec(i)],)) for i in range(50)]
        threads += [threading.Thread(target=hs.append_history, args=([_rec(i)],)) for i in range(50)]
        for t in threads:
            t.start()
        for t in threads:
            t.join()
        data = json.loads(hs.HISTORY_FILE.read_text(encoding="utf-8"))
        self.assertEqual(len(data), 50)
        self.assertEqual(len({d["wo_number"] for d in data}), 50)

    def test_corrupt_file_not_overwritten(self):
        hs.HISTORY_FILE.write_text("{ broken json", encoding="utf-8")
        self.assertEqual(hs.append_history([_rec(9)]), 0)
        self.assertEqual(hs.HISTORY_FILE.read_text(encoding="utf-8"), "{ broken json")


if __name__ == "__main__":
    unittest.main()
