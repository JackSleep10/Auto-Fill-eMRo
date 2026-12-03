import io
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import openpyxl

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import web_app  # noqa: E402
from inventory.tx_parser import TransactionParser  # noqa: E402
from services import batch_service  # noqa: E402


class TestUnifiedInventorySearchAPI(unittest.TestCase):
    def setUp(self):
        self.tmp_dir = tempfile.TemporaryDirectory()
        self.orig_db_file = web_app.InvConfig.DB_FILE
        self.orig_pin = web_app.InvConfig.REFRESH_PIN
        web_app.InvConfig.DB_FILE = Path(self.tmp_dir.name) / "inventory.db"
        web_app.inv_db.init_db()
        self.client = web_app.app.test_client()

    def tearDown(self):
        web_app.InvConfig.DB_FILE = self.orig_db_file
        web_app.InvConfig.REFRESH_PIN = self.orig_pin
        self.tmp_dir.cleanup()

    def _login(self, user="TL248006"):
        with self.client.session_transaction() as sess:
            sess["logged_in"] = True
            sess["user"] = user

    def _seed_sample_data(self):
        snapshot_rows = [
            {
                "location": "DM01",
                "bin": "TYRE02",
                "batch": "4897241",
                "pn": "4.10/3.50-6 TR87",
                "sn": "",
                "description": "TUBE TYPE TYRE",
                "uom": "EA",
                "condition": "FN",
                "avbl": 4.0,
                "rsvd": 0.0,
            },
            {
                "location": "DM01",
                "bin": "RS-3",
                "batch": "4766094",
                "pn": "BOSNY-RED",
                "sn": "",
                "description": "SPRAY PAINT RED",
                "uom": "EA",
                "condition": "SV",
                "avbl": 2.0,
                "rsvd": 1.0,
            },
        ]
        web_app.inv_db.apply_snapshot("DM01", snapshot_rows, "export", (2, 2), "2026-11-24 09:00:00", triggered_by="test")
        # Second snapshot removes BOSNY-RED so it becomes OUT_OF_STOCK
        web_app.inv_db.apply_snapshot("DM01", [snapshot_rows[0]], "export", (1, 1), "2026-11-24 09:30:00", triggered_by="test")

        web_app.inv_db.save_transactions(
            [
                {
                    "transaction_no": "41409704",
                    "transaction_type": "ISSUED",
                    "created_date": "11/24/2026 09:15:00",
                    "tx_datetime": "2026-11-24 09:15:00",
                    "location": "DM01",
                    "bin": "RS-3",
                    "batch": "4766094",
                    "grb": "4766094",
                    "pn": "BOSNY-RED",
                    "sn": "",
                    "condition": "SV",
                    "qty": "2.00",
                    "ac": "TLM-GE-004",
                    "wo_so": "2356161",
                    "issued_to": "TL258728",
                    "issued_to_name": "KHANTHON CHANTHAKHOT",
                    "created_by": "TL248006",
                    "created_name": "BANNATHAT TATA",
                    "status": "OPEN",
                }
            ],
            location="DM01",
            min_date_iso="",
        )

    def test_inv_status_requires_login_and_returns_summary(self):
        resp_unauth = self.client.get("/api/inv/status")
        self.assertEqual(resp_unauth.status_code, 401)

        self._login("TL248006")
        self._seed_sample_data()
        resp = self.client.get("/api/inv/status")
        self.assertEqual(resp.status_code, 200)
        data = resp.get_json()
        self.assertEqual(data["counts"]["in_pns"], 1)
        self.assertEqual(data["counts"]["out_pns"], 1)
        self.assertEqual(data["counts"]["tx_total"], 1)
        self.assertIn("sync", data)
        self.assertIn("locations", data)

    def test_inv_search_filter_and_sort(self):
        self._login("TL248006")
        self._seed_sample_data()

        r_all = self.client.get("/api/inv/search?status=all")
        self.assertEqual(r_all.status_code, 200)
        self.assertEqual(r_all.get_json()["total"], 2)

        r_in = self.client.get("/api/inv/search?status=in&q=TYRE")
        d_in = r_in.get_json()
        self.assertEqual(d_in["total"], 1)
        self.assertEqual(d_in["items"][0]["pn"], "4.10/3.50-6 TR87")

        r_out = self.client.get("/api/inv/search?status=out&q=BOSNY")
        d_out = r_out.get_json()
        self.assertEqual(d_out["total"], 1)
        self.assertEqual(d_out["items"][0]["pn"], "BOSNY-RED")
        self.assertEqual(d_out["items"][0]["status"], "OUT")

    def test_inv_transactions_item_history_and_changes(self):
        self._login("TL248006")
        self._seed_sample_data()

        r_tx = self.client.get("/api/inv/transactions?q=TLM-GE-004&tx_type=ISSUED")
        self.assertEqual(r_tx.status_code, 200)
        d_tx = r_tx.get_json()
        self.assertEqual(d_tx["total"], 1)
        self.assertEqual(d_tx["items"][0]["wo_so"], "2356161")

        r_hist = self.client.get("/api/inv/item-history?location=DM01&pn=BOSNY-RED")
        self.assertEqual(r_hist.status_code, 200)
        d_hist = r_hist.get_json()
        self.assertGreaterEqual(len(d_hist["items"]), 1)
        self.assertEqual(len(d_hist["transactions"]), 1)

        r_chg = self.client.get("/api/inv/changes?days=7")
        self.assertEqual(r_chg.status_code, 200)
        self.assertGreaterEqual(r_chg.get_json()["total"], 1)

    def test_inv_refresh_pin_check_403(self):
        self._login("TL248006")
        web_app.InvConfig.REFRESH_PIN = "654321"
        resp = self.client.post("/api/inv/refresh", json={"pin": "000000"})
        self.assertEqual(resp.status_code, 403)
        self.assertFalse(resp.get_json()["ok"])

    def test_inv_export_xlsx_endpoints(self):
        self._login("TL248006")
        self._seed_sample_data()

        r_stock = self.client.get("/api/inv/export.xlsx?status=all")
        self.assertEqual(r_stock.status_code, 200)
        self.assertTrue(r_stock.data.startswith(b"PK"))
        wb_stock = openpyxl.load_workbook(io.BytesIO(r_stock.data))
        self.assertEqual(wb_stock.active.cell(1, 2).value, "P/N")

        r_tx = self.client.get("/api/inv/export-transactions.xlsx")
        self.assertEqual(r_tx.status_code, 200)
        self.assertTrue(r_tx.data.startswith(b"PK"))
        wb_tx = openpyxl.load_workbook(io.BytesIO(r_tx.data))
        self.assertEqual(wb_tx.active.cell(1, 3).value, "P/N")
        self.assertEqual(wb_tx.active.cell(2, 3).value, "BOSNY-RED")


class TestBatchErrorHandling(unittest.TestCase):
    def setUp(self):
        self.orig_batch_state = {
            k: (list(v) if isinstance(v, list) else v)
            for k, v in batch_service.BATCH_STATE.items()
        }

    def tearDown(self):
        batch_service.BATCH_STATE.clear()
        batch_service.BATCH_STATE.update(self.orig_batch_state)

    def test_run_batch_worker_resets_is_running_on_login_error(self):
        import threading

        class BoomWorker:
            def __init__(self):
                self.lock = threading.Lock()

            def get_creator(self):
                raise RuntimeError("Mock eMRO login timeout")

        batch_service.BATCH_STATE["is_running"] = True
        with patch.object(batch_service, "get_user_worker", return_value=BoomWorker()):
            with patch.object(batch_service, "save_batch_results"):
                batch_service.run_batch_worker(
                    [{"gse": "TLM-BC-141", "description": "PM DEC", "priority": "SCHED"}],
                    user="TL248006",
                )

        self.assertFalse(batch_service.BATCH_STATE["is_running"])
        self.assertIn("Mock eMRO login timeout", batch_service.BATCH_STATE["error"])
        self.assertTrue(any("Mock eMRO login timeout" in l for l in batch_service.BATCH_STATE["logs"]))


class TestHealthAndTxParser(unittest.TestCase):
    def test_health_endpoint_unauthenticated(self):
        client = web_app.app.test_client()
        r = client.get("/api/health")
        self.assertEqual(r.status_code, 200)
        data = r.get_json()
        self.assertTrue(data["ok"])
        self.assertIn("master_count", data)
        self.assertIn("inv_db_ready", data)

    def test_tx_parser_date_normalization(self):
        self.assertEqual(
            TransactionParser.parse_created_date_iso("09/20/2026 09:00:30"),
            "2026-09-20 09:00:30",
        )
        self.assertEqual(
            TransactionParser.parse_created_date_iso("20/09/2026 14:15:00"),
            "2026-09-20 14:15:00",
        )


if __name__ == "__main__":
    unittest.main()
