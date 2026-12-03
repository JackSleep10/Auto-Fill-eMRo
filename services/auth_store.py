"""Hashed dashboard user credential store and IP-based login rate limiting."""
import json
import logging
import os
import threading
import time
from pathlib import Path
from typing import Dict, List, Optional, Tuple

from werkzeug.security import check_password_hash, generate_password_hash

from scraper.config import Config

logger = logging.getLogger("AuthStore")

DEFAULT_USERS_FILE = Config.BASE_DIR / "data" / "users.json"
_STORE_LOCK = threading.Lock()


def _atomic_write_json(path: Path, data: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = path.with_suffix(".json.tmp")
    tmp_path.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
    os.replace(tmp_path, path)


def hash_password(password: str) -> str:
    return generate_password_hash(password, method="pbkdf2:sha256:600000")


def parse_web_users_env(raw_env: str) -> Dict[str, List[str]]:
    """Parses `WEB_USERS=USER1:PASS1,USER2:PASS2a|PASS2b` into `{USER: [PASS, ...]}`."""
    parsed: Dict[str, List[str]] = {}
    if not raw_env:
        return parsed
    for entry in raw_env.split(","):
        entry = entry.strip()
        if not entry or ":" not in entry:
            continue
        user, passes_raw = entry.split(":", 1)
        u = user.strip().upper()
        if not u:
            continue
        passwords = [p for p in passes_raw.split("|") if p]
        if passwords:
            parsed[u] = passwords
    return parsed


def load_users_map(users_file: Optional[Path] = None) -> Dict[str, List[str]]:
    target = users_file or DEFAULT_USERS_FILE
    with _STORE_LOCK:
        if target.exists():
            try:
                raw = json.loads(target.read_text(encoding="utf-8"))
                if isinstance(raw, dict):
                    cleaned: Dict[str, List[str]] = {}
                    for k, v in raw.items():
                        u = str(k).strip().upper()
                        if isinstance(v, dict) and isinstance(v.get("password_hashes"), list):
                            cleaned[u] = [str(h) for h in v["password_hashes"] if h]
                        elif isinstance(v, list):
                            cleaned[u] = [str(h) for h in v if h]
                        elif isinstance(v, str) and v:
                            cleaned[u] = [v]
                    return cleaned
            except Exception as e:
                logger.error(f"Failed to read users file {target}: {e}")
        return {}


def save_users_map(users: Dict[str, List[str]], users_file: Optional[Path] = None) -> None:
    target = users_file or DEFAULT_USERS_FILE
    payload = {u: {"password_hashes": hashes} for u, hashes in sorted(users.items())}
    with _STORE_LOCK:
        _atomic_write_json(target, payload)


def seed_users(plain_users: Dict[str, List[str]], users_file: Optional[Path] = None, overwrite: bool = False) -> Dict[str, List[str]]:
    """Hashes plaintext `{USER: [pass, ...]}` entries and stores them atomically."""
    target = users_file or DEFAULT_USERS_FILE
    existing = {} if overwrite else load_users_map(target)
    for u, passwords in plain_users.items():
        u_up = u.strip().upper()
        if not u_up or not passwords:
            continue
        if overwrite or u_up not in existing:
            existing[u_up] = [hash_password(p) for p in passwords]
    save_users_map(existing, target)
    return existing


def ensure_users_initialized(users_file: Optional[Path] = None) -> Dict[str, List[str]]:
    """Ensures `users_file` is hydrated from `WEB_USERS` if configured."""
    target = users_file or DEFAULT_USERS_FILE
    users = load_users_map(target)
    env_users = parse_web_users_env(os.getenv("WEB_USERS", ""))
    if env_users:
        changed = False
        for u, passwords in env_users.items():
            if u not in users:
                users[u] = [hash_password(p) for p in passwords]
                changed = True
        if changed or not target.exists():
            save_users_map(users, target)
    if not users:
        logger.warning(f"No web dashboard users loaded from {target} or WEB_USERS env var.")
    return users


def verify_user_credentials(username: str, password: str, users_file: Optional[Path] = None) -> bool:
    u = (username or "").strip().upper()
    if not u or not password:
        return False
    users = load_users_map(users_file)
    if not users:
        users = ensure_users_initialized(users_file)
    hashes = users.get(u, [])
    return any(check_password_hash(h, password) for h in hashes)


class LoginRateLimiter:
    """In-memory sliding-window login brute-force protection."""

    def __init__(self, max_failures: int = 5, window_seconds: int = 300, block_seconds: int = 60):
        self.max_failures = max_failures
        self.window_seconds = window_seconds
        self.block_seconds = block_seconds
        self._lock = threading.Lock()
        self._failures: Dict[str, List[float]] = {}
        self._blocked_until: Dict[str, float] = {}

    def is_blocked(self, key: str, now: Optional[float] = None) -> Tuple[bool, int]:
        ts = time.time() if now is None else now
        with self._lock:
            until = self._blocked_until.get(key, 0.0)
            if until > ts:
                return True, max(1, int(until - ts))
            if key in self._blocked_until:
                del self._blocked_until[key]
            return False, 0

    def record_failure(self, key: str, now: Optional[float] = None) -> Tuple[bool, int]:
        ts = time.time() if now is None else now
        cutoff = ts - self.window_seconds
        with self._lock:
            attempts = [t for t in self._failures.get(key, []) if t >= cutoff]
            attempts.append(ts)
            self._failures[key] = attempts
            if len(attempts) >= self.max_failures:
                self._blocked_until[key] = ts + self.block_seconds
                self._failures[key] = []
                return True, self.block_seconds
            return False, self.max_failures - len(attempts)

    def record_success(self, key: str) -> None:
        with self._lock:
            self._failures.pop(key, None)
            self._blocked_until.pop(key, None)
