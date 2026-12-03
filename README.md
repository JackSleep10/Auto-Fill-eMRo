# GSE Work Order & DM01 Inventory Search (Unified Web App)

ระบบเปิดใบงานซ่อมบำรุง GSE (PM / CM) บน eMRO อัตโนมัติ พร้อมฐานข้อมูลค้นหาอะไหล่และประวัติการตัดจ่าย (`Inventory Search` & `Transaction History`) สำหรับ Location `DM01` ในเว็บแอปเดียว

> ดูประวัติการเปลี่ยนแปลงและกฎการทำงานของระบบได้ที่ [PROJECT_NOTES.md](PROJECT_NOTES.md)

---

## ฟีเจอร์หลัก (Features)

1. **GSE Work Order Automation (Batch PM & Ad-Hoc CM):**
   - รองรับ Per-user Session Isolation ตามรหัสพนักงานพร้อม 2FA TOTP อัตโนมัติผ่าน `scraper/emro_auth.py`
   - ปุ่ม **Stop Batch** หยุดงานคิวระหว่างรัน และปุ่ม **Reset Browser** บน Header
   - แยก Google Sheets ชัดเจน: งาน `PM/SCHED` ส่งเข้า Monthly PM Sheet, งาน `CM/UNSCHED` ส่งเข้า Master Log Sheet
2. **Inventory Search & Transaction History (`DM01`):**
   - ซิงก์สต็อกและการตัดจ่ายจาก eMRO อัตโนมัติลง SQLite (WAL) พร้อมค้นหาแบบทันทีบน LAN
   - รองรับทั้งมุมมอง **ตาราง (Table)** และ **การ์ด (Card)** พร้อมส่งออกเป็น Excel (`.xlsx`)
3. **ความปลอดภัยและโหมด Offline LAN:**
   - รหัสผ่านผู้ใช้เข้ารหัส PBKDF2 (`services/auth_store.py` + `data/users.json`) พร้อม Rate Limiting และการป้องกัน CSRF (Same-Origin)
   - ดาวน์โหลด Tailwind CSS และ FontAwesome ไว้ใน `static/vendor/` เพื่อเปิดใช้งานในวง LAN แม้ไม่มีอินเทอร์เน็ต

---

## โครงสร้างโปรเจกต์ (Project Structure)

```text
├── web_app.py                  # Flask entrypoint (Waitress, Blueprints, Security Gate, Headers)
├── start_gse_app.bat           # Launcher หลัก (Flask :8000 + Cloudflare Tunnel)
├── .env / .env.example         # ตัวแปรสภาพแวดล้อม, รหัส eMRO, Webhook URLs, Master CSV URL
├── routes/
│   ├── auth.py                 # Login, Logout, /api/me, /api/health, Dashboard
│   ├── work_orders.py          # /api/gse-master, /api/start-batch, /api/stop-batch, /api/history
│   └── inventory.py            # /api/inv/* Search, Transactions, Changes, Refresh, Export Excel
├── services/
│   ├── auth_store.py           # PBKDF2 hashed credentials & LoginRateLimiter
│   ├── master_service.py       # Atomic GSE Master CSV sync & PM description formatter
│   ├── batch_service.py        # Thread-safe Playwright worker pool & Batch state/cancel
│   └── network_utils.py        # LAN IP detection
├── scraper/
│   ├── config.py               # Environment config loader
│   ├── emro_auth.py            # Shared eMRO login, 2FA, and PrimeFaces popup dismissal
│   ├── gse_wo_creator.py       # GSE W/O Playwright automation & Google Sheets webhooks
│   ├── history_store.py        # Atomic W/O history JSON persistence
│   └── sheet_url_sync.py       # Syncs Cloudflare/LAN URLs to "Online Links" tab
├── project_inventory/inventory/# SQLite WAL store, transaction parser & background scheduler
├── static/
│   ├── js/                     # Modular frontend JS (common.js, work_orders.js, inventory.js)
│   └── vendor/                 # Offline LAN Tailwind & FontAwesome CSS/webfonts
├── data/
│   ├── gse_dashboard.html      # Main unified UI
│   ├── login.html              # Login UI
│   └── users.json              # Local hashed user accounts (gitignored)
└── tests/                      # Unified unittest test suite
```

---

## การเริ่มต้นใช้งานและการทดสอบ (Quick Start & Tests)

1. คัดลอก `.env.example` เป็น `.env` แล้วกรอกค่า `EMRO_USER_*`, `APPS_SCRIPT_URL`, `MASTER_SHEET_CSV_URL`, `FLASK_SECRET_KEY`, และ `WEB_USERS`
2. ดับเบิลคลิก `start_gse_app.bat` เพื่อเปิดระบบ (เข้าใช้งานได้ที่ `http://localhost:8000` หรือผ่าน IP วง LAN)
3. รันชุดทดสอบทั้งหมด:
   ```powershell
   .\.venv\Scripts\python.exe -m unittest discover -s tests -v
   ```
