"""Unit tests for hashed user auth, login rate limiting, CSRF protection, and HTTP security."""
import json
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import web_app  # noqa: E402
from routes import auth as auth_routes  # noqa: E402
from services import auth_store  # noqa: E402


class TestAuthAndSecurity(unittest.TestCase):
    def setUp(self):
        self.tmp_dir = tempfile.TemporaryDirectory()
        self.orig_users_file = auth_store.DEFAULT_USERS_FILE
        auth_store.DEFAULT_USERS_FILE = Path(self.tmp_dir.name) / "users.json"
        auth_store.seed_users(
            {"TL248006": ["TL248006"], "TL248005": ["12345678", "TL248005"]},
            users_file=auth_store.DEFAULT_USERS_FILE,
            overwrite=True,
        )
        auth_routes.login_rate_limiter._failures.clear()
        auth_routes.login_rate_limiter._blocked_until.clear()
        self.client = web_app.app.test_client()

    def tearDown(self):
        auth_store.DEFAULT_USERS_FILE = self.orig_users_file
        auth_routes.login_rate_limiter._failures.clear()
        auth_routes.login_rate_limiter._blocked_until.clear()
        self.tmp_dir.cleanup()

    def test_passwords_are_hashed_not_plaintext(self):
        raw = auth_store.DEFAULT_USERS_FILE.read_text(encoding="utf-8")
        self.assertNotIn("12345678", raw)
        self.assertNotIn('"TL248006"]', raw)
        data = json.loads(raw)
        self.assertTrue(data["TL248006"]["password_hashes"][0].startswith("pbkdf2:sha256:"))
        self.assertTrue(auth_store.verify_user_credentials("tl248005", "12345678"))
        self.assertTrue(auth_store.verify_user_credentials("TL248005", "TL248005"))
        self.assertFalse(auth_store.verify_user_credentials("TL248005", "wrong"))

    def test_unauthenticated_api_401_and_page_redirect(self):
        r_api = self.client.get("/api/history")
        self.assertEqual(r_api.status_code, 401)
        r_root = self.client.get("/")
        self.assertEqual(r_root.status_code, 302)
        self.assertIn("/login", r_root.headers.get("Location", ""))

    def test_login_rate_limit_blocks_after_5_failures(self):
        for _ in range(4):
            r = self.client.post("/login", data={"username": "TL248006", "password": "bad"})
            self.assertEqual(r.status_code, 200)
        # 5th failure still renders 200 with lockout message, 6th triggers 429 block
        r5 = self.client.post("/login", data={"username": "TL248006", "password": "bad"})
        self.assertIn(r5.status_code, (200, 429))
        r6 = self.client.post("/login", data={"username": "TL248006", "password": "bad"})
        self.assertEqual(r6.status_code, 429)

    def test_csrf_same_origin_and_security_headers(self):
        r_login = self.client.post(
            "/login",
            data={"username": "TL248006", "password": "TL248006"},
            follow_redirects=False,
        )
        self.assertEqual(r_login.status_code, 302)
        self.assertEqual(r_login.headers.get("X-Content-Type-Options"), "nosniff")
        self.assertEqual(r_login.headers.get("X-Frame-Options"), "SAMEORIGIN")
        self.assertEqual(r_login.headers.get("Referrer-Policy"), "same-origin")

        # Cross-origin mutation rejected
        r_evil = self.client.post(
            "/api/stop-batch",
            headers={"Origin": "https://evil.example"},
        )
        self.assertEqual(r_evil.status_code, 403)

        # Same-origin mutation accepted
        r_ok = self.client.post(
            "/api/stop-batch",
            headers={"Origin": "http://localhost"},
        )
        self.assertEqual(r_ok.status_code, 200)

    def test_sync_endpoints_reject_get_method(self):
        with self.client.session_transaction() as sess:
            sess["logged_in"] = True
            sess["user"] = "TL248006"
        self.assertEqual(self.client.get("/api/sync-master-sheet").status_code, 405)
        self.assertEqual(self.client.get("/api/sync-online-url").status_code, 405)


if __name__ == "__main__":
    unittest.main()
