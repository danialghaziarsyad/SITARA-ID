"""Read-only reconciliation by default; merge SQLite rows with --apply."""
import argparse
import json
import os
import sqlite3
import sys
from datetime import datetime, timezone
from pathlib import Path

from psycopg.types.json import Jsonb

sys.path.insert(0, str(Path(__file__).parent))
from db import connection  # noqa: E402

TABLES = [
    "staff", "customers", "cards", "auth_sessions", "login_attempts", "categories",
    "deposits", "captures", "items", "reviews", "transactions", "wallet_ledger",
    "idempotency", "audit_events", "events", "registration_limits", "simulation",
]
SERIAL_TABLES = ["staff", "customers", "cards", "categories", "reviews", "wallet_ledger", "audit_events", "events"]
UNIQUE_KEYS = {
    "staff": [("username",)],
    "customers": [("code",), ("contact",)],
    "cards": [("identifier",)],
    "categories": [("label",)],
    "items": [("capture_id",)],
    "transactions": [("deposit_id",), ("receipt_code",)],
    "wallet_ledger": [("transaction_id",)],
}
SIMULATION_ARCHIVE = "sitara_migration_archive"
BACKUP_ROOT = Path(".migration-backups/postgres-production")


def read_sqlite(path):
    if not path.exists():
        raise RuntimeError(f"SQLite source not found: {path}")
    uri = f"file:{path.resolve().as_posix()}?mode=ro"
    with sqlite3.connect(uri, uri=True) as src:
        src.row_factory = sqlite3.Row
        integrity = src.execute("PRAGMA integrity_check").fetchone()[0]
        fk_errors = src.execute("PRAGMA foreign_key_check").fetchall()
        if integrity != "ok" or fk_errors:
            raise RuntimeError(f"SQLite integrity check failed: integrity={integrity}, foreign_key_errors={len(fk_errors)}")
        actual = {r[0] for r in src.execute("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'")}
        required = set(TABLES) | {"schema_migrations"}
        if actual != required:
            raise RuntimeError(f"SQLite table inventory mismatch: missing={sorted(required-actual)}, extra={sorted(actual-required)}")
        rows = {table: [dict(r) for r in src.execute(f'SELECT * FROM "{table}"')] for table in TABLES + ["schema_migrations"]}
        primary_keys = {}
        columns = {}
        for table in TABLES + ["schema_migrations"]:
            cols = src.execute(f'PRAGMA table_info("{table}")').fetchall()
            columns[table] = {r[1] for r in cols}
            primary_keys[table] = [r[1] for r in sorted((r for r in cols if r[5]), key=lambda r: r[5])]
        return rows, primary_keys, columns


def verify_pg_backup(path):
    manifest_path = path / "manifest.json"
    if not manifest_path.is_file():
        raise RuntimeError(f"Verified PostgreSQL backup is required before migration: {path}")
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    if manifest.get("format") != "sitara-postgres-logical-backup-v1":
        raise RuntimeError("PostgreSQL backup format is not recognized.")
    from backup_postgres import verify_rows
    failures = [table for table, meta in manifest["tables"].items() if not verify_rows(path, table, meta)]
    if failures:
        raise RuntimeError(f"PostgreSQL backup verification failed for tables: {', '.join(failures)}")
    return manifest


def postgres_rows(db, table):
    return [dict(row) for row in db.execute(f'SELECT * FROM "{table}"')]


def primary_keys(db, table):
    return [r[0] for r in db.execute("""SELECT kcu.column_name
        FROM information_schema.table_constraints tc
        JOIN information_schema.key_column_usage kcu
          ON kcu.constraint_name=tc.constraint_name AND kcu.table_schema=tc.table_schema
         AND kcu.table_name=tc.table_name
        WHERE tc.table_schema='public' AND tc.table_name=? AND tc.constraint_type='PRIMARY KEY'
        ORDER BY kcu.ordinal_position""", (table,))]


def row_key(row, columns):
    return tuple(row[column] for column in columns)


def table_plan(source_rows, target_rows, source_pk, target_pk, table):
    if source_pk != target_pk:
        raise RuntimeError(f"Primary-key schema mismatch for {table}: sqlite={source_pk}, postgres={target_pk}")
    source_index = {row_key(row, source_pk): row for row in source_rows[table]}
    target_index = {row_key(row, target_pk): row for row in target_rows}
    insert = []
    duplicate = []
    for key, row in source_index.items():
        existing = target_index.get(key)
        if existing is not None:
            if existing == row:
                duplicate.append(key)
                continue
            if table == "simulation":
                continue
            raise RuntimeError(f"Primary-key conflict in {table}; no target row was changed.")
        for unique in UNIQUE_KEYS.get(table, []):
            value = row_key(row, unique)
            if any(all(target.get(col) is not None for col in unique) and row_key(target, unique) == value for target in target_rows):
                raise RuntimeError(f"Unique-key conflict in {table} on {unique}; no target row was changed.")
        insert.append(row)
    return insert, duplicate


def schema_inventory(db, table):
    return {r[0] for r in db.execute("""SELECT column_name FROM information_schema.columns
        WHERE table_schema='public' AND table_name=?""", (table,))}


def reconcile(db, source_rows, source_pk, source_columns):
    target_tables = {r[0] for r in db.execute("""SELECT table_name FROM information_schema.tables
        WHERE table_schema='public' AND table_type='BASE TABLE'""")}
    missing = (set(TABLES) | {"schema_migrations"}) - target_tables
    if missing:
        raise RuntimeError(f"PostgreSQL SITARA schema is incomplete: {sorted(missing)}")

    plans = {}
    target_snapshots = {}
    for table in TABLES + ["schema_migrations"]:
        target_columns = schema_inventory(db, table)
        source_table_columns = source_columns[table]
        if source_table_columns != target_columns:
            raise RuntimeError(f"Column schema mismatch for {table}: sqlite_only={sorted(source_table_columns-target_columns)}, postgres_only={sorted(target_columns-source_table_columns)}")
        target = postgres_rows(db, table)
        target_snapshots[table] = target
        pg_pk = primary_keys(db, table)
        plans[table] = table_plan(source_rows, target, source_pk[table], pg_pk, table)

    sim_source = source_rows["simulation"]
    sim_target = target_snapshots["simulation"]
    if len(sim_source) != 1 or len(sim_target) != 1:
        raise RuntimeError("Expected exactly one simulation singleton row in both databases.")
    return target_tables, target_snapshots, plans


def summary(source_rows, target_snapshots, plans):
    print("TABLE | SQLITE | POSTGRES | INSERT | EXACT MATCH")
    for table in TABLES + ["schema_migrations"]:
        insert, duplicates = plans[table]
        if table == "simulation":
            # A differing singleton is archived rather than replacing active PG settings.
            insert = []
        print(f"{table} | {len(source_rows[table])} | {len(target_snapshots[table])} | {len(insert)} | {len(duplicates)}")


def archive_simulation(db, row, source_name):
    db.execute(f"""CREATE TABLE IF NOT EXISTS {SIMULATION_ARCHIVE} (
        source_name TEXT NOT NULL,
        source_table TEXT NOT NULL,
        source_key TEXT NOT NULL,
        row_data JSONB NOT NULL,
        archived_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        PRIMARY KEY (source_name, source_table, source_key)
    )""")
    source_key = json.dumps({"id": row["id"]}, sort_keys=True, separators=(",", ":"))
    old = db.execute(f"SELECT row_data FROM {SIMULATION_ARCHIVE} WHERE source_name=? AND source_table=? AND source_key=?",
                     (source_name, "simulation", source_key)).fetchone()
    if old:
        if dict(old["row_data"]) != row:
            raise RuntimeError("A different archived simulation row already exists; migration stopped.")
        return False
    db.execute(f"INSERT INTO {SIMULATION_ARCHIVE}(source_name,source_table,source_key,row_data) VALUES(?,?,?,?)",
               (source_name, "simulation", source_key, Jsonb(row)))
    return True


def simulation_archive_matches(db, row, source_name):
    exists = db.execute("""SELECT 1 FROM information_schema.tables
        WHERE table_schema='public' AND table_name=?""", (SIMULATION_ARCHIVE,)).fetchone()
    if not exists:
        return False
    source_key = json.dumps({"id": row["id"]}, sort_keys=True, separators=(",", ":"))
    archived = db.execute(f"SELECT row_data FROM {SIMULATION_ARCHIVE} WHERE source_name=? AND source_table='simulation' AND source_key=?",
                          (source_name, source_key)).fetchone()
    if not archived:
        return False
    if dict(archived["row_data"]) != row:
        raise RuntimeError("Archived SQLite simulation settings differ from the source backup.")
    return True


def apply_merge(source_path, source_rows, source_pk, backup_manifest):
    # Make a fresh consistent SQLite snapshot and verify it before touching PG.
    stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    fresh = source_path.with_name(f"{source_path.stem}.before-migration-{stamp}{source_path.suffix}")
    with sqlite3.connect(source_path) as src, sqlite3.connect(fresh) as dst:
        src.backup(dst)
    fresh_rows, fresh_pk, fresh_columns = read_sqlite(fresh)
    if fresh_rows != source_rows or fresh_pk != source_pk:
        fresh.unlink(missing_ok=True)
        raise RuntimeError("Fresh SQLite backup differs from audited source; migration aborted.")

    source_name = f"sqlite:{source_path.name}"
    with connection() as db:
        db.execute("BEGIN")
        try:
            # Block concurrent writes while rechecking the exact merge plan.
            for table in TABLES + ["schema_migrations"]:
                db.execute(f'LOCK TABLE "{table}" IN SHARE ROW EXCLUSIVE MODE')
            _, target_rows, plans = reconcile(db, source_rows, source_pk, fresh_columns)
            archived = archive_simulation(db, source_rows["simulation"][0], source_name)
            imported = {}
            for table in TABLES + ["schema_migrations"]:
                inserts, _ = plans[table]
                if table == "simulation":
                    continue
                imported[table] = 0
                for row in inserts:
                    columns = list(row)
                    column_sql = ",".join('"' + col.replace('"', '""') + '"' for col in columns)
                    marks = ",".join("?" for _ in columns)
                    db.execute(f'INSERT INTO "{table}" ({column_sql}) VALUES ({marks})', tuple(row[col] for col in columns))
                    imported[table] += 1
            final_counts = {table: db.execute(f'SELECT COUNT(*) AS n FROM "{table}"').fetchone()["n"] for table in TABLES + ["schema_migrations"]}
            for table in TABLES + ["schema_migrations"]:
                if final_counts[table] != len(target_rows[table]) + imported.get(table, 0):
                    raise RuntimeError(f"Post-merge row-count verification failed for {table}.")
                source_pk_columns = source_pk[table]
                if table == "simulation":
                    continue
                for source_row in source_rows[table]:
                    condition = " AND ".join(f'"{col}"=?' for col in source_pk_columns)
                    found = db.execute(f'SELECT * FROM "{table}" WHERE {condition}', tuple(source_row[col] for col in source_pk_columns)).fetchone()
                    if found is None or dict(found) != source_row:
                        raise RuntimeError(f"Post-merge content verification failed for {table}.")
            archive_row = db.execute(f"SELECT row_data FROM {SIMULATION_ARCHIVE} WHERE source_name=? AND source_table='simulation' AND source_key=?",
                                     (source_name, json.dumps({"id": source_rows["simulation"][0]["id"]}, sort_keys=True, separators=(",", ":")))).fetchone()
            if archive_row is None or dict(archive_row["row_data"]) != source_rows["simulation"][0]:
                raise RuntimeError("Simulation archive content verification failed.")
            db.commit()
        except Exception:
            db.rollback()
            raise

    # setval is not transactional. Advance every generated ID sequence after
    # the atomic data commit; retrying this step is safe.
    with connection() as db:
        for table in SERIAL_TABLES:
            db.execute(f"SELECT setval(pg_get_serial_sequence('{table}','id'), GREATEST(COALESCE((SELECT MAX(id) FROM {table}),1),1), (SELECT MAX(id) IS NOT NULL FROM {table}))")
    return imported, archived, fresh


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--apply", action="store_true", help="merge after verified PG and SQLite backups; default is read-only")
    parser.add_argument("--sqlite", default=os.environ.get("SITARA_LEGACY_SQLITE", str(Path(__file__).parent / "sitara.sqlite3")))
    parser.add_argument("--postgres-backup", default=str(BACKUP_ROOT))
    args = parser.parse_args()
    if not os.environ.get("DATABASE_URL", "").strip():
        raise SystemExit("DATABASE_URL must be set privately; no database was accessed.")
    source = Path(args.sqlite)
    source_rows, source_pk, source_columns = read_sqlite(source)
    backup_manifest = verify_pg_backup(Path(args.postgres_backup))
    print("SQLite integrity and foreign keys: PASS")
    print("PostgreSQL backup file checksums: PASS")
    with connection() as db:
        _, target_rows, plans = reconcile(db, source_rows, source_pk, source_columns)
        summary(source_rows, target_rows, plans)
        sim_equal = source_rows["simulation"][0] == target_rows["simulation"][0]
        sim_archived = simulation_archive_matches(db, source_rows["simulation"][0], f"sqlite:{source.name}")
        print("SIMULATION_ROW_MATCH=" + str(sim_equal))
        print("SIMULATION_SOURCE_ACTION=" + ("already matches" if sim_equal else "already archived" if sim_archived else "archive source settings; preserve active PostgreSQL singleton"))
        print("POSTGRES_BACKUP_TABLES=" + str(len(backup_manifest["tables"])))
    if not args.apply:
        print("DRY_RUN=PASS; no PostgreSQL data or schema changed")
        return
    imported, archived, fresh = apply_merge(source, source_rows, source_pk, backup_manifest)
    print("MIGRATION_COMMITTED=True")
    print("FRESH_SQLITE_BACKUP=" + str(fresh))
    print("SOURCE_SIMULATION_ARCHIVED=" + str(archived))
    print("IMPORTED_ROWS=" + json.dumps(imported, sort_keys=True))


if __name__ == "__main__":
    main()
