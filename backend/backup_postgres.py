"""Create and verify a read-only logical snapshot of accessible public tables."""
import gzip
import base64
import hashlib
import json
import os
import sys
from datetime import date, datetime, time
from decimal import Decimal
from pathlib import Path
from uuid import UUID

import psycopg
from psycopg import sql
from psycopg.rows import dict_row


def json_default(value):
    if isinstance(value, (date, datetime, time)):
        return value.isoformat()
    if isinstance(value, (Decimal, UUID)):
        return str(value)
    if isinstance(value, (bytes, bytearray, memoryview)):
        return {"__bytes_base64__": base64.b64encode(bytes(value)).decode("ascii")}
    raise TypeError(f"unsupported backup value type: {type(value).__name__}")


def canonical(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"), default=json_default)


def write_rows(conn, out_dir, table, pk_columns):
    qtable = sql.Identifier("public", table)
    order = sql.SQL(" ORDER BY ") + sql.SQL(",").join(map(sql.Identifier, pk_columns)) if pk_columns else sql.SQL("")
    cursor = conn.execute(sql.SQL("SELECT * FROM {}{}").format(qtable, order))
    path = out_dir / "tables" / (table + ".jsonl.gz")
    digest = hashlib.sha256()
    count = 0
    with gzip.open(path, "wt", encoding="utf-8", newline="\n") as stream:
        for row in cursor:
            line = canonical(row)
            stream.write(line + "\n")
            digest.update(line.encode("utf-8") + b"\n")
            count += 1
    return {"rows": count, "sha256": digest.hexdigest(), "file": str(path.relative_to(out_dir)).replace("\\", "/")}


def verify_rows(out_dir, table, expected):
    path = out_dir / expected["file"]
    digest = hashlib.sha256()
    count = 0
    with gzip.open(path, "rt", encoding="utf-8") as stream:
        for line in stream:
            parsed = json.loads(line)
            canonical_line = canonical(parsed) + "\n"
            digest.update(canonical_line.encode("utf-8"))
            count += 1
    return count == expected["rows"] and digest.hexdigest() == expected["sha256"]


def main():
    uri = os.environ.get("DATABASE_URL", "").strip()
    if not uri:
        raise SystemExit("DATABASE_URL is not set; no database was accessed.")
    out_dir = Path(sys.argv[1] if len(sys.argv) > 1 else ".migration-backups/postgres-production")
    if out_dir.exists() and any(out_dir.iterdir()):
        raise SystemExit(f"Refusing to overwrite an existing backup directory: {out_dir}")
    out_dir.mkdir(parents=True, exist_ok=True)
    (out_dir / "tables").mkdir()

    manifest = {"format": "sitara-postgres-logical-backup-v1", "tables": {}}
    with psycopg.connect(uri, autocommit=False, row_factory=dict_row, connect_timeout=15) as conn:
        conn.execute("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY")
        manifest["database"] = conn.execute("SELECT current_database() AS name, current_setting('server_version') AS version").fetchone()
        tables = conn.execute("""SELECT table_name FROM information_schema.tables
            WHERE table_schema='public' AND table_type='BASE TABLE' ORDER BY table_name""").fetchall()
        for item in tables:
            table = item["table_name"]
            columns = conn.execute("""SELECT column_name, ordinal_position, data_type, udt_name,
                    is_nullable, column_default, is_identity, identity_generation
                FROM information_schema.columns WHERE table_schema='public' AND table_name=%s
                ORDER BY ordinal_position""", (table,)).fetchall()
            constraints = conn.execute("""SELECT tc.constraint_name, tc.constraint_type,
                    pg_get_constraintdef(c.oid, true) AS definition
                FROM information_schema.table_constraints tc
                JOIN pg_namespace n ON n.nspname=tc.constraint_schema
                JOIN pg_class r ON r.relname=tc.table_name AND r.relnamespace=n.oid
                JOIN pg_constraint c ON c.conrelid=r.oid AND c.conname=tc.constraint_name
                WHERE tc.table_schema='public' AND tc.table_name=%s ORDER BY tc.constraint_name""", (table,)).fetchall()
            indexes = conn.execute("SELECT indexname,indexdef FROM pg_indexes WHERE schemaname='public' AND tablename=%s ORDER BY indexname", (table,)).fetchall()
            pk = conn.execute("""SELECT a.attname AS column_name
                FROM pg_index i JOIN LATERAL unnest(i.indkey) WITH ORDINALITY k(attnum,ord) ON true
                JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=k.attnum
                WHERE i.indrelid=to_regclass(%s) AND i.indisprimary ORDER BY k.ord""", (f'public.{table}',)).fetchall()
            data = write_rows(conn, out_dir, table, [row["column_name"] for row in pk])
            manifest["tables"][table] = {
                **data,
                "columns": columns,
                "constraints": constraints,
                "indexes": indexes,
                "primary_key": [row["column_name"] for row in pk],
            }
        conn.rollback()

    manifest_path = out_dir / "manifest.json"
    manifest_path.write_text(canonical(manifest) + "\n", encoding="utf-8")
    checks = {table: verify_rows(out_dir, table, meta) for table, meta in manifest["tables"].items()}
    if not all(checks.values()):
        raise SystemExit("Backup verification failed; do not proceed with migration.")
    print("READ_ONLY_SNAPSHOT_VERIFIED=True")
    print("PUBLIC_TABLES=" + str(len(checks)))
    print("TOTAL_ROWS=" + str(sum(meta["rows"] for meta in manifest["tables"].values())))
    for table, meta in manifest["tables"].items():
        print(f"{table}={meta['rows']}")
    print("MANIFEST=" + str(manifest_path.resolve()))


if __name__ == "__main__":
    main()
