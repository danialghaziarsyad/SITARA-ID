import os
import sqlite3
from contextlib import contextmanager
from pathlib import Path

DB_PATH = Path(os.environ.get("SITARA_DB", Path(__file__).parent / "sitara.sqlite3"))


@contextmanager
def connection():
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    db = sqlite3.connect(DB_PATH, timeout=10, isolation_level=None)
    db.row_factory = sqlite3.Row
    db.execute("PRAGMA foreign_keys=ON")
    db.execute("PRAGMA busy_timeout=10000")
    try:
        yield db
    finally:
        db.close()


def migrate():
    with connection() as db:
        db.execute("PRAGMA journal_mode=WAL")
        db.executescript("""
        CREATE TABLE IF NOT EXISTS schema_migrations(version INTEGER PRIMARY KEY);
        CREATE TABLE IF NOT EXISTS staff(
            id INTEGER PRIMARY KEY, username TEXT UNIQUE NOT NULL,
            password_hash TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1
        );
        CREATE TABLE IF NOT EXISTS customers(
            id INTEGER PRIMARY KEY, code TEXT UNIQUE NOT NULL, name TEXT NOT NULL,
            contact TEXT, pin_hash TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'ACTIVE',
            card_status TEXT NOT NULL DEFAULT 'NOT_PRINTED', created_at TEXT NOT NULL
        );
        CREATE UNIQUE INDEX IF NOT EXISTS customer_contact_unique
            ON customers(contact) WHERE contact IS NOT NULL;
        CREATE TABLE IF NOT EXISTS cards(
            id INTEGER PRIMARY KEY, customer_id INTEGER NOT NULL REFERENCES customers(id),
            identifier TEXT UNIQUE NOT NULL, active INTEGER NOT NULL DEFAULT 1,
            created_at TEXT NOT NULL, revoked_at TEXT
        );
        CREATE TABLE IF NOT EXISTS auth_sessions(
            token_hash TEXT PRIMARY KEY, role TEXT NOT NULL, principal_id INTEGER NOT NULL,
            expires_at TEXT NOT NULL, revoked INTEGER NOT NULL DEFAULT 0
        );
        CREATE TABLE IF NOT EXISTS login_attempts(
            identifier TEXT PRIMARY KEY, attempts INTEGER NOT NULL, locked_until TEXT
        );
        CREATE TABLE IF NOT EXISTS categories(
            id INTEGER PRIMARY KEY, label TEXT UNIQUE NOT NULL,
            price_per_kg INTEGER NOT NULL CHECK(price_per_kg>=0),
            active INTEGER NOT NULL DEFAULT 1
        );
        CREATE TABLE IF NOT EXISTS deposits(
            id TEXT PRIMARY KEY, customer_id INTEGER NOT NULL REFERENCES customers(id),
            status TEXT NOT NULL, mode TEXT NOT NULL DEFAULT 'SIMULATION',
            revision INTEGER NOT NULL DEFAULT 0, confirmed_revision INTEGER,
            platform_cleared INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS captures(
            id TEXT PRIMARY KEY, deposit_id TEXT NOT NULL REFERENCES deposits(id),
            label TEXT NOT NULL, confidence REAL NOT NULL,
            grams INTEGER NOT NULL, stable INTEGER NOT NULL,
            platform_empty INTEGER NOT NULL, connected INTEGER NOT NULL,
            raw_counts INTEGER, filtered_counts INTEGER,
            created_at TEXT NOT NULL, consumed INTEGER NOT NULL DEFAULT 0
        );
        CREATE TABLE IF NOT EXISTS items(
            id TEXT PRIMARY KEY, deposit_id TEXT NOT NULL REFERENCES deposits(id),
            capture_id TEXT UNIQUE NOT NULL REFERENCES captures(id),
            ai_label TEXT NOT NULL, confidence REAL NOT NULL,
            category_id INTEGER REFERENCES categories(id),
            grams INTEGER NOT NULL, price_per_kg INTEGER,
            amount INTEGER, review_state TEXT NOT NULL,
            status TEXT NOT NULL, created_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS reviews(
            id INTEGER PRIMARY KEY, item_id TEXT NOT NULL REFERENCES items(id),
            staff_id INTEGER NOT NULL REFERENCES staff(id), action TEXT NOT NULL,
            old_category_id INTEGER, new_category_id INTEGER,
            reason TEXT NOT NULL, created_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS transactions(
            id TEXT PRIMARY KEY, deposit_id TEXT UNIQUE NOT NULL REFERENCES deposits(id),
            customer_id INTEGER NOT NULL REFERENCES customers(id),
            total_grams INTEGER NOT NULL, total_amount INTEGER NOT NULL,
            receipt_code TEXT UNIQUE NOT NULL, completed_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS wallet_ledger(
            id INTEGER PRIMARY KEY, customer_id INTEGER NOT NULL REFERENCES customers(id),
            transaction_id TEXT UNIQUE NOT NULL REFERENCES transactions(id),
            amount INTEGER NOT NULL, mode TEXT NOT NULL DEFAULT 'SIMULATION',
            created_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS idempotency(
            actor TEXT NOT NULL, scope TEXT NOT NULL, key TEXT NOT NULL,
            fingerprint TEXT NOT NULL, response_json TEXT NOT NULL,
            PRIMARY KEY(actor, scope, key)
        );
        CREATE TABLE IF NOT EXISTS audit_events(
            id INTEGER PRIMARY KEY, actor TEXT NOT NULL, action TEXT NOT NULL,
            entity TEXT NOT NULL, reason TEXT, created_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS simulation(
            id INTEGER PRIMARY KEY CHECK(id=1), category_id INTEGER,
            confidence REAL NOT NULL DEFAULT 0.90, grams INTEGER NOT NULL DEFAULT 500,
            stable INTEGER NOT NULL DEFAULT 1, platform_empty INTEGER NOT NULL DEFAULT 1,
            connected INTEGER NOT NULL DEFAULT 1, raw_counts INTEGER NOT NULL DEFAULT 125000,
            filtered_counts INTEGER NOT NULL DEFAULT 124998
        );
        CREATE TABLE IF NOT EXISTS events(
            id INTEGER PRIMARY KEY, kind TEXT NOT NULL, entity_id TEXT NOT NULL,
            created_at TEXT NOT NULL
        );
        INSERT OR IGNORE INTO simulation(id) VALUES(1);
        INSERT OR IGNORE INTO schema_migrations(version) VALUES(1);
        """)
        if not db.execute("SELECT 1 FROM schema_migrations WHERE version=2").fetchone():
            db.execute("ALTER TABLE simulation ADD COLUMN fail_next_confirm INTEGER NOT NULL DEFAULT 0")
            db.execute("INSERT INTO schema_migrations(version) VALUES(2)")
        if not db.execute("SELECT 1 FROM schema_migrations WHERE version=3").fetchone():
            db.execute("""CREATE TABLE registration_limits(
                client_id TEXT PRIMARY KEY, window_start TEXT NOT NULL, registrations INTEGER NOT NULL
            )""")
            db.execute("INSERT INTO schema_migrations(version) VALUES(3)")
