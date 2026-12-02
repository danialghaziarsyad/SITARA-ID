"""PostgreSQL-only database access for SITARA."""
import os
import re
from contextlib import contextmanager
from urllib.parse import parse_qs, urlparse


class PgRow(dict):
    """Mapping row with sqlite.Row-compatible positional lookup."""
    def __getitem__(self, key):
        if isinstance(key, int):
            return tuple(self.values())[key]
        return super().__getitem__(key)


def _pg_row_factory(cursor):
    if cursor.description is None:
        return lambda values: values
    names = [col.name for col in cursor.description]
    return lambda values: PgRow(zip(names, values))


class PgCursor:
    def __init__(self, cursor):
        self.cursor = cursor
        self._first = None
        self.lastrowid = None
        self.rowcount = -1

    def execute(self, sql, params=()):
        self.cursor.execute(sql, params)
        self.rowcount = self.cursor.rowcount
        return self

    def fetchone(self):
        return self.cursor.fetchone()

    def fetchall(self):
        return self.cursor.fetchall()

    def __iter__(self):
        return iter(self.cursor)

    def __next__(self):
        return next(self.cursor)


class PgConnection:
    def __init__(self, conn):
        self.conn = conn

    def execute(self, sql, params=()):
        sql = sql.strip()
        if sql.upper() == "BEGIN IMMEDIATE":
            sql = "BEGIN"
        if "i.rowid" in sql:
            sql = sql.replace("i.rowid", "i.id")
        if sql.upper().startswith("INSERT OR IGNORE INTO"):
            sql = re.sub(r"^INSERT OR IGNORE INTO", "INSERT INTO", sql, flags=re.I)
            sql = sql.rstrip().rstrip(";") + " ON CONFLICT DO NOTHING"
        if sql.upper().startswith("INSERT OR REPLACE INTO REGISTRATION_LIMITS"):
            sql = """INSERT INTO registration_limits(client_id,window_start,registrations)
                     VALUES(%s,%s,1) ON CONFLICT(client_id) DO UPDATE
                     SET window_start=EXCLUDED.window_start, registrations=1"""
        wants_id = bool(re.match(r"INSERT\s+INTO\s+(customers|categories)\b", sql, re.I)) and "RETURNING" not in sql.upper()
        sql = sql.replace("?", "%s")
        if wants_id:
            sql = sql.rstrip().rstrip(";") + " RETURNING id"
        cursor = PgCursor(self.conn.cursor(row_factory=_pg_row_factory))
        try:
            cursor.execute(sql, params)
        except Exception as exc:
            try:
                import psycopg
                if isinstance(exc, psycopg.errors.IntegrityError):
                    raise IntegrityError(str(exc)) from exc
            except ImportError:
                pass
            raise
        if wants_id:
            row = cursor.fetchone()
            cursor.lastrowid = row["id"]
        return cursor

    def executescript(self, script):
        for statement in script.split(";"):
            if statement.strip():
                self.execute(statement)

    def commit(self):
        if self.conn.info.transaction_status != psycopg.pq.TransactionStatus.IDLE:
            self.conn.execute("COMMIT")

    def rollback(self):
        if self.conn.info.transaction_status != psycopg.pq.TransactionStatus.IDLE:
            self.conn.execute("ROLLBACK")

    def close(self):
        self.conn.close()


try:
    import psycopg
    IntegrityError = psycopg.errors.IntegrityError
except ImportError:  # fail clearly at connection time when environment is incomplete
    psycopg = None
    IntegrityError = Exception


def database_url():
    testing = os.environ.get("SITARA_TESTING") == "1"
    name = "SITARA_TEST_DATABASE_URL" if testing else "DATABASE_URL"
    value = os.environ.get(name, "").strip()
    if not value:
        raise RuntimeError(f"{name} wajib diatur. SITARA hanya menggunakan PostgreSQL.")
    if "[YOUR-DATABASE-PASSWORD]" in value:
        raise RuntimeError(f"{name} masih berisi placeholder. Ganti [YOUR-DATABASE-PASSWORD] dengan password database.")
    if testing:
        if not os.environ.get("DATABASE_URL", "").strip():
            raise RuntimeError("DATABASE_URL production harus tersedia saat menjalankan test agar isolasi database dapat diverifikasi.")
        test = urlparse(value)
        production = urlparse(os.environ.get("DATABASE_URL", ""))
        same_endpoint = test.hostname == production.hostname and test.path == production.path
        # Supabase's shared pooler uses one regional hostname and the same
        # /postgres database path for every project. Its username includes the
        # project ref (postgres.<ref>), so include that when identifying the DB.
        test_project = test.username.partition(".")[2] if test.username and test.username.startswith("postgres.") else None
        production_project = production.username.partition(".")[2] if production.username and production.username.startswith("postgres.") else None
        supabase_pooler = bool(test.hostname and test.hostname.endswith("pooler.supabase.com"))
        same_database = same_endpoint and not (
            supabase_pooler and test_project and production_project and test_project != production_project
        )
        options = parse_qs(test.query).get("options", [""])[0]
        test_schema = "search_path=sitara_test" in options.replace("%3D", "=").replace("%3d", "=")
        if same_database and not test_schema:
            raise RuntimeError("Database test harus terpisah dari production (project/database berbeda atau schema sitara_test).")
    return value


@contextmanager
def connection():
    if psycopg is None:
        raise RuntimeError("Dependensi psycopg belum terpasang.")
    conn = psycopg.connect(database_url(), autocommit=True, connect_timeout=10)
    test_schema = os.environ.get("SITARA_TEST_SCHEMA", "").strip()
    if test_schema:
        if os.environ.get("SITARA_TESTING") != "1" or not re.fullmatch(r"[A-Za-z][A-Za-z0-9_]*", test_schema):
            conn.close()
            raise RuntimeError("SITARA_TEST_SCHEMA hanya boleh berupa nama schema sederhana dalam mode testing.")
        conn.execute(psycopg.sql.SQL("SET search_path TO {}").format(psycopg.sql.Identifier(test_schema)))
    db = PgConnection(conn)
    try:
        yield db
    finally:
        db.close()


SCHEMA = """
CREATE TABLE IF NOT EXISTS schema_migrations(version INTEGER PRIMARY KEY);
CREATE TABLE IF NOT EXISTS staff(id BIGSERIAL PRIMARY KEY, username TEXT UNIQUE NOT NULL,password_hash TEXT NOT NULL,active INTEGER NOT NULL DEFAULT 1);
CREATE TABLE IF NOT EXISTS customers(id BIGSERIAL PRIMARY KEY,code TEXT UNIQUE NOT NULL,name TEXT NOT NULL,contact TEXT,pin_hash TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'ACTIVE',card_status TEXT NOT NULL DEFAULT 'NOT_PRINTED',created_at TEXT NOT NULL);
CREATE UNIQUE INDEX IF NOT EXISTS customer_contact_unique ON customers(contact) WHERE contact IS NOT NULL;
CREATE TABLE IF NOT EXISTS cards(id BIGSERIAL PRIMARY KEY,customer_id BIGINT NOT NULL REFERENCES customers(id),identifier TEXT UNIQUE NOT NULL,active INTEGER NOT NULL DEFAULT 1,created_at TEXT NOT NULL,revoked_at TEXT);
CREATE TABLE IF NOT EXISTS auth_sessions(token_hash TEXT PRIMARY KEY,role TEXT NOT NULL,principal_id BIGINT NOT NULL,expires_at TEXT NOT NULL,revoked INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS login_attempts(identifier TEXT PRIMARY KEY,attempts INTEGER NOT NULL,locked_until TEXT);
CREATE TABLE IF NOT EXISTS categories(id BIGSERIAL PRIMARY KEY,label TEXT UNIQUE NOT NULL,price_per_kg BIGINT NOT NULL CHECK(price_per_kg>=0),active INTEGER NOT NULL DEFAULT 1);
CREATE TABLE IF NOT EXISTS deposits(id TEXT PRIMARY KEY,customer_id BIGINT NOT NULL REFERENCES customers(id),status TEXT NOT NULL,mode TEXT NOT NULL DEFAULT 'SIMULATION',revision INTEGER NOT NULL DEFAULT 0,confirmed_revision INTEGER,platform_cleared INTEGER NOT NULL DEFAULT 1,created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS captures(id TEXT PRIMARY KEY,deposit_id TEXT NOT NULL REFERENCES deposits(id),label TEXT NOT NULL,confidence DOUBLE PRECISION NOT NULL,grams BIGINT NOT NULL,stable INTEGER NOT NULL,platform_empty INTEGER NOT NULL,connected INTEGER NOT NULL,raw_counts BIGINT,filtered_counts BIGINT,created_at TEXT NOT NULL,consumed INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS items(id TEXT PRIMARY KEY,deposit_id TEXT NOT NULL REFERENCES deposits(id),capture_id TEXT UNIQUE NOT NULL REFERENCES captures(id),ai_label TEXT NOT NULL,confidence DOUBLE PRECISION NOT NULL,category_id BIGINT REFERENCES categories(id),grams BIGINT NOT NULL,price_per_kg BIGINT,amount BIGINT,review_state TEXT NOT NULL,status TEXT NOT NULL,created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS reviews(id BIGSERIAL PRIMARY KEY,item_id TEXT NOT NULL REFERENCES items(id),staff_id BIGINT NOT NULL REFERENCES staff(id),action TEXT NOT NULL,old_category_id BIGINT,new_category_id BIGINT,reason TEXT NOT NULL,created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS transactions(id TEXT PRIMARY KEY,deposit_id TEXT UNIQUE NOT NULL REFERENCES deposits(id),customer_id BIGINT NOT NULL REFERENCES customers(id),total_grams BIGINT NOT NULL,total_amount BIGINT NOT NULL,receipt_code TEXT UNIQUE NOT NULL,completed_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS wallet_ledger(id BIGSERIAL PRIMARY KEY,customer_id BIGINT NOT NULL REFERENCES customers(id),transaction_id TEXT UNIQUE NOT NULL REFERENCES transactions(id),amount BIGINT NOT NULL,mode TEXT NOT NULL DEFAULT 'SIMULATION',created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS idempotency(actor TEXT NOT NULL,scope TEXT NOT NULL,key TEXT NOT NULL,fingerprint TEXT NOT NULL,response_json TEXT NOT NULL,PRIMARY KEY(actor,scope,key));
CREATE TABLE IF NOT EXISTS audit_events(id BIGSERIAL PRIMARY KEY,actor TEXT NOT NULL,action TEXT NOT NULL,entity TEXT NOT NULL,reason TEXT,created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS simulation(id BIGINT PRIMARY KEY CHECK(id=1),category_id BIGINT,confidence DOUBLE PRECISION NOT NULL DEFAULT 0.90,grams BIGINT NOT NULL DEFAULT 500,stable INTEGER NOT NULL DEFAULT 1,platform_empty INTEGER NOT NULL DEFAULT 1,connected INTEGER NOT NULL DEFAULT 1,raw_counts BIGINT NOT NULL DEFAULT 125000,filtered_counts BIGINT NOT NULL DEFAULT 124998,fail_next_confirm INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS events(id BIGSERIAL PRIMARY KEY,kind TEXT NOT NULL,entity_id TEXT NOT NULL,created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS registration_limits(client_id TEXT PRIMARY KEY,window_start TEXT NOT NULL,registrations INTEGER NOT NULL);
INSERT INTO simulation(id) VALUES(1) ON CONFLICT DO NOTHING;
INSERT INTO schema_migrations(version) VALUES(1),(2),(3) ON CONFLICT DO NOTHING;
"""


def migrate():
    with connection() as db:
        db.executescript(SCHEMA)
        db.execute("ALTER TABLE simulation ADD COLUMN IF NOT EXISTS fail_next_confirm INTEGER NOT NULL DEFAULT 0")
