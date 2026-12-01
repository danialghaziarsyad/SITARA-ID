import hashlib
import hmac
import json
import os
import secrets
import sqlite3
import uuid
from datetime import datetime, timedelta, timezone
from decimal import Decimal, ROUND_HALF_UP

from fastapi import HTTPException


def now():
    return datetime.now(timezone.utc).isoformat()


def uid():
    return uuid.uuid4().hex


def hash_secret(value):
    salt = os.urandom(16)
    digest = hashlib.scrypt(value.encode(), salt=salt, n=2**14, r=8, p=1)
    return salt.hex() + ":" + digest.hex()


def verify_secret(value, stored):
    try:
        salt, digest = stored.split(":")
        check = hashlib.scrypt(value.encode(), salt=bytes.fromhex(salt), n=2**14, r=8, p=1)
        return hmac.compare_digest(check, bytes.fromhex(digest))
    except (ValueError, TypeError):
        return False


def issue_token(db, role, principal_id):
    token = secrets.token_urlsafe(32)
    digest = hashlib.sha256(token.encode()).hexdigest()
    expiry = (datetime.now(timezone.utc) + timedelta(hours=2 if role == "customer" else 8)).isoformat()
    db.execute(
        "INSERT INTO auth_sessions VALUES(?,?,?,?,0)",
        (digest, role, principal_id, expiry),
    )
    return token


def current(db, token, role=None):
    digest = hashlib.sha256(token.encode()).hexdigest()
    row = db.execute(
        "SELECT * FROM auth_sessions WHERE token_hash=? AND revoked=0 AND expires_at>?",
        (digest, now()),
    ).fetchone()
    if not row:
        raise HTTPException(401, "Sesi berakhir. Silakan masuk kembali.")
    if role and row["role"] != role:
        raise HTTPException(403, "Akses tidak diizinkan.")
    if row["role"] == "customer":
        customer = db.execute("SELECT status FROM customers WHERE id=?", (row["principal_id"],)).fetchone()
        if not customer or customer["status"] != "ACTIVE":
            raise HTTPException(403, "Akun tidak aktif.")
    return dict(row)


def get_deposit(db, deposit_id, principal):
    row = db.execute("SELECT * FROM deposits WHERE id=?", (deposit_id,)).fetchone()
    if not row or (principal["role"] == "customer" and row["customer_id"] != principal["principal_id"]):
        raise HTTPException(404, "Sesi setoran tidak ditemukan.")
    return row


def deposit_view(db, deposit_id, principal):
    row = get_deposit(db, deposit_id, principal)
    items = [dict(item) for item in db.execute(
        """SELECT i.*, c.label category FROM items i
           LEFT JOIN categories c ON c.id=i.category_id
           WHERE i.deposit_id=? ORDER BY i.created_at, i.rowid""", (deposit_id,)
    )]
    result = dict(row)
    result["items"] = items
    result["total_amount"] = sum(item["amount"] or 0 for item in items if item["status"] == "VALIDATED")
    result["total_grams"] = sum(item["grams"] for item in items if item["status"] == "VALIDATED")
    transaction = db.execute("SELECT * FROM transactions WHERE deposit_id=?", (deposit_id,)).fetchone()
    result["receipt"] = dict(transaction) if transaction else None
    return result


def amount(grams, price):
    return int((Decimal(grams) * Decimal(price) / Decimal(1000)).quantize(Decimal(1), rounding=ROUND_HALF_UP))


def event(db, kind, entity_id):
    db.execute("INSERT INTO events(kind,entity_id,created_at) VALUES(?,?,?)", (kind, entity_id, now()))


def audit(db, actor, action, entity, reason=None):
    db.execute(
        "INSERT INTO audit_events(actor,action,entity,reason,created_at) VALUES(?,?,?,?,?)",
        (actor, action, entity, reason, now()),
    )


def idem(db, actor, scope, key, fingerprint):
    row = db.execute(
        "SELECT fingerprint,response_json FROM idempotency WHERE actor=? AND scope=? AND key=?",
        (actor, scope, key),
    ).fetchone()
    if row:
        if row["fingerprint"] != fingerprint:
            raise HTTPException(409, "Kunci idempotensi dipakai untuk permintaan berbeda.")
        return json.loads(row["response_json"])
    return None


def remember(db, actor, scope, key, fingerprint, response):
    db.execute(
        "INSERT INTO idempotency VALUES(?,?,?,?,?)",
        (actor, scope, key, fingerprint, json.dumps(response)),
    )


def fingerprint(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True).encode()).hexdigest()


def lock(db):
    db.execute("BEGIN IMMEDIATE")


def ensure_category(db, category_id):
    row = db.execute("SELECT * FROM categories WHERE id=? AND active=1", (category_id,)).fetchone()
    if not row:
        raise HTTPException(422, "Kategori tidak aktif atau tidak ditemukan.")
    return row


def locked_login(db, identifier):
    row = db.execute("SELECT locked_until FROM login_attempts WHERE identifier=?", (identifier,)).fetchone()
    if row and row["locked_until"] and row["locked_until"] > now():
        raise HTTPException(429, "Terlalu banyak percobaan. Coba lagi nanti.")


def failed_login(db, identifier):
    row = db.execute("SELECT attempts FROM login_attempts WHERE identifier=?", (identifier,)).fetchone()
    attempts = (row["attempts"] if row else 0) + 1
    locked_until = (datetime.now(timezone.utc) + timedelta(minutes=5)).isoformat() if attempts >= 5 else None
    db.execute(
        """INSERT INTO login_attempts(identifier,attempts,locked_until) VALUES(?,?,?)
        ON CONFLICT(identifier) DO UPDATE SET attempts=excluded.attempts,locked_until=excluded.locked_until""",
        (identifier, attempts, locked_until),
    )
