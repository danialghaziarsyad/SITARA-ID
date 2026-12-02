import asyncio
import base64
import io
import json
import os
import secrets
from contextlib import asynccontextmanager
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Annotated, Literal

import qrcode
from fastapi import Depends, FastAPI, Header, HTTPException, Query, Request
from fastapi.responses import FileResponse, Response, StreamingResponse
from fastapi.staticfiles import StaticFiles
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field, field_validator

from db import IntegrityError, connection, migrate
from core import (
    amount, audit, current, deposit_view, ensure_category, event, failed_login,
    fingerprint, get_deposit, hash_secret, idem, issue_token, lock, locked_login,
    now, remember, uid, verify_secret,
)


@asynccontextmanager
async def lifespan(_app):
    migrate()
    username = os.environ.get("SITARA_STAFF_USER")
    password = os.environ.get("SITARA_STAFF_PASSWORD")
    if username and password:
        with connection() as db:
            if not db.execute("SELECT 1 FROM staff WHERE username=?", (username,)).fetchone():
                db.execute("INSERT INTO staff(username,password_hash) VALUES(?,?)", (username, hash_secret(password)))
            else:
                db.execute("UPDATE staff SET password_hash=?, active=1 WHERE username=?", (hash_secret(password), username))
    yield


app = FastAPI(title="SITARA Simulation API", lifespan=lifespan)
allowed_origins = [origin.strip() for origin in os.environ.get(
    "SITARA_ALLOWED_ORIGINS",
    "https://sitara-id.web.app,https://sitara-id.firebaseapp.com,https://sitara-id.onrender.com,http://localhost:5173,http://127.0.0.1:5173,http://localhost:8000,http://127.0.0.1:8000",
).split(",") if origin.strip()]
app.add_middleware(
    CORSMiddleware,
    allow_origins=allowed_origins,
    allow_credentials=False,
    allow_methods=["GET", "POST", "PUT", "PATCH", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type", "Idempotency-Key"],
)


@app.get("/api/health")
def health():
    with connection() as db:
        db.execute("SELECT 1").fetchone()
    return {"status": "ok", "database": "postgresql"}


def principal(authorization: Annotated[str | None, Header()] = None):
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(401, "Masuk terlebih dahulu.")
    with connection() as db:
        return current(db, authorization[7:])


def staff(actor=Depends(principal)):
    if actor["role"] != "staff":
        raise HTTPException(403, "Hanya petugas.")
    return actor


def customer(actor=Depends(principal)):
    if actor["role"] != "customer":
        raise HTTPException(403, "Hanya nasabah.")
    return actor


def request_key(key: Annotated[str | None, Header(alias="Idempotency-Key")] = None):
    if not key or len(key) > 120 or len(key) < 8:
        raise HTTPException(422, "Idempotency-Key wajib diisi (8–120 karakter).")
    return key


class Registration(BaseModel):
    name: str = Field(min_length=2, max_length=100)
    contact: str | None = Field(default=None, max_length=100)
    pin: str = Field(pattern=r"^\d{6}$")
    consent: Literal[True]

    @field_validator("name")
    @classmethod
    def normalize_name(cls, value):
        normalized = " ".join(value.split())
        if len(normalized) < 2:
            raise ValueError("Nama wajib diisi.")
        return normalized

    @field_validator("contact")
    @classmethod
    def normalize_contact(cls, value):
        return value.strip().lower() or None if value else None


class Login(BaseModel):
    identifier: str = Field(min_length=1, max_length=150)
    pin: str = Field(pattern=r"^\d{6}$")


class StaffLogin(BaseModel):
    username: str
    password: str


class CategoryInput(BaseModel):
    label: str = Field(min_length=2, max_length=80)
    price_per_kg: int = Field(ge=0, le=1_000_000)
    active: bool = True


class SimulationInput(BaseModel):
    category_id: int | None = None
    confidence: float = Field(ge=0, le=1)
    grams: int = Field(ge=-20_000, le=20_000)
    stable: bool = True
    platform_empty: bool = True
    connected: bool = True
    raw_counts: int = 125000
    filtered_counts: int = 124998
    fail_next_confirm: bool = False


class ClassificationInput(BaseModel):
    label: str = Field(min_length=1, max_length=80)
    confidence: float = Field(ge=0, le=1)


class ReviewInput(BaseModel):
    action: Literal["verify", "correct", "reject"]
    category_id: int | None = None
    reason: str = Field(min_length=3, max_length=500)


class ConfirmInput(BaseModel):
    revision: int


def qr_data(identifier):
    image = qrcode.make("SITARA:" + identifier)
    output = io.BytesIO()
    image.save(output, format="PNG")
    return "data:image/png;base64," + base64.b64encode(output.getvalue()).decode()


def customer_public(db, customer_id):
    row = db.execute("SELECT id,code,name,contact,status,card_status,created_at FROM customers WHERE id=?", (customer_id,)).fetchone()
    card = db.execute("SELECT identifier FROM cards WHERE customer_id=? AND active=1", (customer_id,)).fetchone()
    balance = int(db.execute("SELECT COALESCE(SUM(amount),0) FROM wallet_ledger WHERE customer_id=?", (customer_id,)).fetchone()[0])
    return {**dict(row), "qr": "SITARA:" + card["identifier"], "qr_image": qr_data(card["identifier"]), "balance": balance}


@app.post("/api/customers/register")
def register(body: Registration, request: Request, key: str = Depends(request_key)):
    with connection() as db:
        lock(db)
        fp = fingerprint(body.model_dump())
        old = idem(db, "registration", "register", key, fp)
        if old:
            db.commit()
            return old
        client_id = request.client.host if request.client else "unknown"
        limit = db.execute("SELECT * FROM registration_limits WHERE client_id=?", (client_id,)).fetchone()
        window_start = datetime.now(timezone.utc) - timedelta(hours=1)
        if limit and datetime.fromisoformat(limit["window_start"]) > window_start and limit["registrations"] >= 30:
            raise HTTPException(429, "Batas registrasi demo tercapai. Hubungi petugas.")
        if body.contact and db.execute("SELECT 1 FROM customers WHERE contact=?", (body.contact,)).fetchone():
            raise HTTPException(409, "Kontak sudah digunakan. Hubungi petugas untuk pemulihan akun.")
        code = "ST-" + secrets.token_hex(5).upper()
        cursor = db.execute(
            "INSERT INTO customers(code,name,contact,pin_hash,created_at) VALUES(?,?,?,?,?)",
            (code, body.name, body.contact, hash_secret(body.pin), now()),
        )
        customer_id = cursor.lastrowid
        db.execute("INSERT INTO cards(customer_id,identifier,created_at) VALUES(?,?,?)", (customer_id, secrets.token_urlsafe(24), now()))
        token = issue_token(db, "customer", customer_id)
        result = {"token": token, "customer": customer_public(db, customer_id)}
        remember(db, "registration", "register", key, fp, result)
        if limit and datetime.fromisoformat(limit["window_start"]) > window_start:
            db.execute("UPDATE registration_limits SET registrations=registrations+1 WHERE client_id=?", (client_id,))
        else:
            db.execute("INSERT OR REPLACE INTO registration_limits VALUES(?,?,1)", (client_id, now()))
        audit(db, f"customer:{customer_id}", "register", code)
        event(db, "customer.created", str(customer_id))
        db.commit()
        return result


@app.post("/api/auth/customer/login")
def login_customer(body: Login):
    identifier = body.identifier.strip()
    with connection() as db:
        lock(db)
        locked_login(db, "customer:" + identifier)
        if identifier.startswith("SITARA:"):
            row = db.execute("""SELECT c.* FROM customers c JOIN cards k ON k.customer_id=c.id
                WHERE k.identifier=? AND k.active=1""", (identifier[7:],)).fetchone()
        else:
            row = db.execute("SELECT * FROM customers WHERE code=?", (identifier,)).fetchone()
        if not row or row["status"] != "ACTIVE" or not verify_secret(body.pin, row["pin_hash"]):
            failed_login(db, "customer:" + identifier)
            db.commit()
            raise HTTPException(401, "ID/QR atau PIN tidak sesuai.")
        db.execute("DELETE FROM login_attempts WHERE identifier=?", ("customer:" + identifier,))
        token = issue_token(db, "customer", row["id"])
        db.commit()
        return {"token": token, "customer": customer_public(db, row["id"])}


@app.post("/api/auth/staff/login")
def login_staff(body: StaffLogin):
    with connection() as db:
        lock(db)
        locked_login(db, "staff:" + body.username)
        row = db.execute("SELECT * FROM staff WHERE username=? AND active=1", (body.username,)).fetchone()
        if not row or not verify_secret(body.password, row["password_hash"]):
            failed_login(db, "staff:" + body.username)
            db.commit()
            raise HTTPException(401, "Kredensial petugas tidak sesuai.")
        db.execute("DELETE FROM login_attempts WHERE identifier=?", ("staff:" + body.username,))
        token = issue_token(db, "staff", row["id"])
        db.commit()
        return {"token": token, "role": "staff", "username": row["username"]}


@app.get("/api/auth/me")
def me(actor=Depends(principal)):
    with connection() as db:
        if actor["role"] == "customer":
            return {"role": "customer", "customer": customer_public(db, actor["principal_id"])}
        row = db.execute("SELECT username FROM staff WHERE id=?", (actor["principal_id"],)).fetchone()
        return {"role": "staff", "username": row["username"]}


@app.post("/api/auth/logout")
def logout(authorization: Annotated[str | None, Header()] = None, actor=Depends(principal)):
    with connection() as db:
        db.execute("UPDATE auth_sessions SET revoked=1 WHERE token_hash=?", (actor["token_hash"],))
    return {"ok": True}


@app.get("/api/categories")
def categories(actor=Depends(principal)):
    with connection() as db:
        return [dict(row) for row in db.execute("SELECT * FROM categories WHERE active=1 ORDER BY label")]


@app.get("/api/staff/categories")
def staff_categories(actor=Depends(staff)):
    with connection() as db:
        return [dict(row) for row in db.execute("SELECT * FROM categories ORDER BY label")]


@app.post("/api/staff/categories")
def create_category(body: CategoryInput, actor=Depends(staff)):
    with connection() as db:
        try:
            cursor = db.execute("INSERT INTO categories(label,price_per_kg,active) VALUES(?,?,?)", (body.label.strip(), body.price_per_kg, int(body.active)))
        except IntegrityError:
            raise HTTPException(409, "Kategori sudah ada.")
        audit(db, f"staff:{actor['principal_id']}", "category.create", str(cursor.lastrowid))
        event(db, "category.updated", str(cursor.lastrowid))
        return {"id": cursor.lastrowid}


@app.patch("/api/staff/categories/{category_id}")
def update_category(category_id: int, body: CategoryInput, actor=Depends(staff)):
    with connection() as db:
        if not db.execute("SELECT 1 FROM categories WHERE id=?", (category_id,)).fetchone():
            raise HTTPException(404, "Kategori tidak ditemukan.")
        try:
            db.execute("UPDATE categories SET label=?,price_per_kg=?,active=? WHERE id=?", (body.label.strip(), body.price_per_kg, int(body.active), category_id))
        except IntegrityError:
            raise HTTPException(409, "Nama kategori sudah ada.")
        audit(db, f"staff:{actor['principal_id']}", "category.update", str(category_id))
        event(db, "category.updated", str(category_id))
        return {"ok": True}


@app.get("/api/staff/customers")
def customers(q: str = "", actor=Depends(staff)):
    with connection() as db:
        rows = db.execute("SELECT id FROM customers WHERE code LIKE ? OR name LIKE ? ORDER BY id DESC LIMIT 100", (f"%{q}%", f"%{q}%")).fetchall()
        return [customer_public(db, row["id"]) for row in rows]


@app.get("/api/staff/customers/{customer_id}/card")
def card(customer_id: int, actor=Depends(staff)):
    with connection() as db:
        if not db.execute("SELECT 1 FROM customers WHERE id=?", (customer_id,)).fetchone():
            raise HTTPException(404, "Nasabah tidak ditemukan.")
        return customer_public(db, customer_id)


@app.post("/api/staff/customers/{customer_id}/card/mark-printed")
def mark_printed(customer_id: int, actor=Depends(staff)):
    with connection() as db:
        if not db.execute("UPDATE customers SET card_status='PRINTED' WHERE id=?", (customer_id,)).rowcount:
            raise HTTPException(404, "Nasabah tidak ditemukan.")
        audit(db, f"staff:{actor['principal_id']}", "card.printed", str(customer_id))
        event(db, "card.updated", str(customer_id))
        return customer_public(db, customer_id)


@app.post("/api/staff/customers/{customer_id}/card/rotate")
def rotate_card(customer_id: int, actor=Depends(staff)):
    with connection() as db:
        lock(db)
        if not db.execute("SELECT 1 FROM customers WHERE id=?", (customer_id,)).fetchone():
            raise HTTPException(404, "Nasabah tidak ditemukan.")
        db.execute("UPDATE cards SET active=0,revoked_at=? WHERE customer_id=? AND active=1", (now(), customer_id))
        db.execute("INSERT INTO cards(customer_id,identifier,created_at) VALUES(?,?,?)", (customer_id, secrets.token_urlsafe(24), now()))
        db.execute("UPDATE customers SET card_status='NOT_PRINTED' WHERE id=?", (customer_id,))
        audit(db, f"staff:{actor['principal_id']}", "card.rotate", str(customer_id), "Kartu lama dicabut")
        event(db, "card.updated", str(customer_id))
        db.commit()
        return customer_public(db, customer_id)


@app.post("/api/deposits")
def start_deposit(actor=Depends(customer)):
    with connection() as db:
        lock(db)
        open_session = db.execute(
            "SELECT id FROM deposits WHERE customer_id=? AND status IN ('DRAFT','NEEDS_REVIEW','READY_CONFIRM')",
            (actor["principal_id"],),
        ).fetchone()
        if open_session:
            result = deposit_view(db, open_session["id"], actor)
            db.commit()
            return result
        scenario = db.execute("SELECT connected,platform_empty FROM simulation WHERE id=1").fetchone()
        if not scenario["connected"] or not scenario["platform_empty"]:
            raise HTTPException(409, "Siapkan simulator dan kosongkan platform sebelum memulai sesi.")
        deposit_id = uid()
        db.execute(
            "INSERT INTO deposits(id,customer_id,status,created_at) VALUES(?,?,'DRAFT',?)",
            (deposit_id, actor["principal_id"], now()),
        )
        event(db, "deposit.updated", deposit_id)
        result = deposit_view(db, deposit_id, actor)
        db.commit()
        return result


@app.get("/api/deposits/{deposit_id}")
def get_session(deposit_id: str, actor=Depends(principal)):
    with connection() as db:
        return deposit_view(db, deposit_id, actor)


@app.get("/api/deposits")
def my_deposits(actor=Depends(customer)):
    with connection() as db:
        rows = db.execute("SELECT id FROM deposits WHERE customer_id=? ORDER BY created_at DESC LIMIT 30", (actor["principal_id"],)).fetchall()
        return [deposit_view(db, row["id"], actor) for row in rows]


@app.get("/api/staff/simulation")
def simulation(actor=Depends(staff)):
    with connection() as db:
        return dict(db.execute("SELECT * FROM simulation WHERE id=1").fetchone())


@app.put("/api/staff/simulation")
def configure_simulation(body: SimulationInput, actor=Depends(staff)):
    with connection() as db:
        if body.category_id is not None:
            ensure_category(db, body.category_id)
        db.execute("""UPDATE simulation SET category_id=?,confidence=?,grams=?,stable=?,
            platform_empty=?,connected=?,raw_counts=?,filtered_counts=?,fail_next_confirm=? WHERE id=1""",
            (body.category_id, body.confidence, body.grams, int(body.stable), int(body.platform_empty),
             int(body.connected), body.raw_counts, body.filtered_counts, int(body.fail_next_confirm)),
        )
        audit(db, f"staff:{actor['principal_id']}", "simulation.configure", "simulation")
        event(db, "simulation.updated", "simulation")
        return dict(db.execute("SELECT * FROM simulation WHERE id=1").fetchone())


@app.post("/api/deposits/{deposit_id}/capture")
def capture(deposit_id: str, body: ClassificationInput | None = None, actor=Depends(customer)):
    with connection() as db:
        lock(db)
        deposit = get_deposit(db, deposit_id, actor)
        if deposit["status"] not in ("DRAFT", "READY_CONFIRM") or not deposit["platform_cleared"]:
            raise HTTPException(409, "Kosongkan platform dan siapkan siklus timbang berikutnya.")
        scenario = db.execute("SELECT * FROM simulation WHERE id=1").fetchone()
        if not scenario["connected"]:
            raise HTTPException(503, "Simulator tidak siap.")
        if scenario["platform_empty"]:
            raise HTTPException(409, "Tempatkan satu kategori objek pada platform.")
        category = db.execute("SELECT label FROM categories WHERE id=? AND active=1", (scenario["category_id"],)).fetchone()
        label = body.label if body else (category["label"] if category else "UNKNOWN")
        confidence = body.confidence if body else scenario["confidence"]
        capture_id = uid()
        db.execute("""INSERT INTO captures(id,deposit_id,label,confidence,grams,stable,platform_empty,connected,
            raw_counts,filtered_counts,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)""",
            (capture_id, deposit_id, label, confidence,
             scenario["grams"], scenario["stable"], scenario["platform_empty"], scenario["connected"],
             scenario["raw_counts"], scenario["filtered_counts"], now()),
        )
        event(db, "capture.created", deposit_id)
        result = dict(db.execute("SELECT * FROM captures WHERE id=?", (capture_id,)).fetchone())
        db.commit()
        return result


@app.post("/api/deposits/{deposit_id}/items")
def add_item(deposit_id: str, capture_id: str, key: str = Depends(request_key), actor=Depends(customer)):
    with connection() as db:
        lock(db)
        scope = f"item:{deposit_id}"
        who = f"customer:{actor['principal_id']}"
        fp = fingerprint({"capture_id": capture_id})
        old = idem(db, who, scope, key, fp)
        if old:
            db.commit()
            return old
        deposit = get_deposit(db, deposit_id, actor)
        if deposit["status"] not in ("DRAFT", "READY_CONFIRM") or not deposit["platform_cleared"]:
            raise HTTPException(409, "Sesi belum siap menerima item.")
        sample = db.execute(
            "SELECT * FROM captures WHERE id=? AND deposit_id=? AND consumed=0", (capture_id, deposit_id)
        ).fetchone()
        if not sample:
            raise HTTPException(409, "Hasil tangkapan tidak ditemukan atau sudah digunakan.")
        age = datetime.now(timezone.utc) - datetime.fromisoformat(sample["created_at"])
        if age.total_seconds() > 30:
            raise HTTPException(409, "Hasil sudah kedaluwarsa. Ukur kembali.")
        if not sample["connected"] or sample["platform_empty"] or not sample["stable"] or not 0 < sample["grams"] <= 20_000:
            raise HTTPException(409, "Berat tidak valid atau tidak stabil. Ukur kembali.")
        category = db.execute("SELECT * FROM categories WHERE label=? AND active=1", (sample["label"],)).fetchone()
        review = sample["confidence"] < .90 or not category
        item_id = uid()
        db.execute("""INSERT INTO items(id,deposit_id,capture_id,ai_label,confidence,category_id,
            grams,price_per_kg,amount,review_state,status,created_at)
            VALUES(?,?,?,?,?,?,?,?,?,?,?,?)""",
            (item_id, deposit_id, capture_id, sample["label"], sample["confidence"],
             category["id"] if category else None, sample["grams"],
             category["price_per_kg"] if category and not review else None,
             amount(sample["grams"], category["price_per_kg"]) if category and not review else None,
             "PENDING" if review else "AUTO_VALIDATED", "NEEDS_REVIEW" if review else "VALIDATED", now()),
        )
        db.execute("UPDATE captures SET consumed=1 WHERE id=?", (capture_id,))
        db.execute(
            "UPDATE deposits SET revision=revision+1,status=?,platform_cleared=0,confirmed_revision=NULL WHERE id=?",
            ("NEEDS_REVIEW" if review else "READY_CONFIRM", deposit_id),
        )
        event(db, "review.requested" if review else "deposit.updated", deposit_id)
        result = deposit_view(db, deposit_id, actor)
        remember(db, who, scope, key, fp, result)
        db.commit()
        return result


@app.post("/api/deposits/{deposit_id}/platform-clear")
def clear_platform(deposit_id: str, actor=Depends(customer)):
    with connection() as db:
        lock(db)
        deposit = get_deposit(db, deposit_id, actor)
        if deposit["status"] not in ("READY_CONFIRM", "NEEDS_REVIEW", "DRAFT"):
            raise HTTPException(409, "Sesi sudah ditutup.")
        scenario = db.execute("SELECT platform_empty,connected FROM simulation WHERE id=1").fetchone()
        if not scenario["connected"] or not scenario["platform_empty"]:
            raise HTTPException(409, "Kosongkan platform sebelum menimbang item berikutnya.")
        db.execute("UPDATE deposits SET platform_cleared=1 WHERE id=?", (deposit_id,))
        event(db, "deposit.updated", deposit_id)
        result = deposit_view(db, deposit_id, actor)
        db.commit()
        return result


@app.get("/api/staff/reviews")
def review_queue(actor=Depends(staff)):
    with connection() as db:
        return [dict(row) for row in db.execute("""SELECT i.*, d.customer_id, c.code customer_code
            FROM items i JOIN deposits d ON d.id=i.deposit_id
            JOIN customers c ON c.id=d.customer_id WHERE i.status='NEEDS_REVIEW' ORDER BY i.created_at""")]


@app.post("/api/staff/reviews/{item_id}/resolve")
def resolve_review(item_id: str, body: ReviewInput, actor=Depends(staff)):
    with connection() as db:
        lock(db)
        item = db.execute("SELECT * FROM items WHERE id=? AND status='NEEDS_REVIEW'", (item_id,)).fetchone()
        if not item:
            raise HTTPException(409, "Item sudah diproses atau tidak ditemukan.")
        deposit = db.execute("SELECT * FROM deposits WHERE id=?", (item["deposit_id"],)).fetchone()
        if deposit["status"] != "NEEDS_REVIEW":
            raise HTTPException(409, "Sesi sudah berubah.")
        if body.action == "verify":
            if item["category_id"] is None:
                raise HTTPException(422, "Kategori tidak dikenal. Pilih kategori yang benar.")
            category = ensure_category(db, item["category_id"])
        elif body.action == "correct":
            if body.category_id is None:
                raise HTTPException(422, "Pilih kategori yang benar.")
            category = ensure_category(db, body.category_id)
        else:
            category = None
        if body.action == "reject":
            db.execute("UPDATE items SET status='REJECTED',review_state='STAFF_REJECTED' WHERE id=?", (item_id,))
            db.execute("UPDATE deposits SET status='REJECTED',revision=revision+1,confirmed_revision=NULL WHERE id=?", (deposit["id"],))
        else:
            db.execute("""UPDATE items SET status='VALIDATED',review_state=?,category_id=?,price_per_kg=?,amount=?
                WHERE id=?""", ("STAFF_VERIFIED" if body.action == "verify" else "STAFF_CORRECTED",
                category["id"], category["price_per_kg"], amount(item["grams"], category["price_per_kg"]), item_id))
            remaining = db.execute("SELECT COUNT(*) FROM items WHERE deposit_id=? AND status='NEEDS_REVIEW'", (deposit["id"],)).fetchone()[0]
            db.execute("UPDATE deposits SET status=?,revision=revision+1,confirmed_revision=NULL WHERE id=?",
                ("NEEDS_REVIEW" if remaining else "READY_CONFIRM", deposit["id"]))
        db.execute("""INSERT INTO reviews(item_id,staff_id,action,old_category_id,new_category_id,reason,created_at)
            VALUES(?,?,?,?,?,?,?)""", (item_id, actor["principal_id"], body.action, item["category_id"],
            category["id"] if category else None, body.reason, now()))
        audit(db, f"staff:{actor['principal_id']}", "review." + body.action, item_id, body.reason)
        event(db, "review.resolved", deposit["id"])
        result = deposit_view(db, deposit["id"], actor)
        db.commit()
        return result


@app.post("/api/deposits/{deposit_id}/confirm")
def confirm(deposit_id: str, body: ConfirmInput, key: str = Depends(request_key), actor=Depends(customer)):
    with connection() as db:
        lock(db)
        who = f"customer:{actor['principal_id']}"
        scope = f"confirm:{deposit_id}"
        fp = fingerprint(body.model_dump())
        # Serialize confirmations for this deposit. Under READ COMMITTED, a
        # waiter sees the committed status/idempotency record after this lock.
        db.execute("SELECT id FROM deposits WHERE id=? FOR UPDATE", (deposit_id,)).fetchone()
        deposit = get_deposit(db, deposit_id, actor)
        old = idem(db, who, scope, key, fp)
        if old:
            db.commit()
            return old
        existing = db.execute("SELECT 1 FROM transactions WHERE deposit_id=?", (deposit_id,)).fetchone()
        if existing:
            result = deposit_view(db, deposit_id, actor)
            remember(db, who, scope, key, fp, result)
            db.commit()
            return result
        scenario = db.execute("SELECT fail_next_confirm FROM simulation WHERE id=1 FOR UPDATE").fetchone()
        if scenario["fail_next_confirm"]:
            db.execute("UPDATE simulation SET fail_next_confirm=0 WHERE id=1")
            db.commit()
            raise HTTPException(503, "Gangguan simulasi sebelum commit. Coba lagi dengan kunci yang sama.")
        if deposit["status"] != "READY_CONFIRM" or deposit["revision"] != body.revision:
            raise HTTPException(409, "Ringkasan berubah. Periksa dan konfirmasi versi terbaru.")
        items = db.execute("SELECT * FROM items WHERE deposit_id=?", (deposit_id,)).fetchall()
        if not items or any(
            i["status"] != "VALIDATED" or i["category_id"] is None
            or i["price_per_kg"] is None or i["amount"] is None
            or not 0 < i["grams"] <= 20_000
            or amount(i["grams"], i["price_per_kg"]) != i["amount"]
            for i in items
        ):
            raise HTTPException(409, "Item belum valid seluruhnya.")
        total = sum(i["amount"] for i in items)
        grams = sum(i["grams"] for i in items)
        transaction_id = uid()
        receipt_code = "SIM-" + secrets.token_hex(5).upper()
        db.execute("""INSERT INTO transactions(id,deposit_id,customer_id,total_grams,total_amount,receipt_code,completed_at)
            VALUES(?,?,?,?,?,?,?)""", (transaction_id, deposit_id, actor["principal_id"], grams, total, receipt_code, now()))
        db.execute("INSERT INTO wallet_ledger(customer_id,transaction_id,amount,created_at) VALUES(?,?,?,?)",
            (actor["principal_id"], transaction_id, total, now()))
        db.execute("UPDATE deposits SET status='COMPLETED',confirmed_revision=? WHERE id=?", (body.revision, deposit_id))
        audit(db, who, "deposit.completed", deposit_id)
        event(db, "transaction.completed", deposit_id)
        result = deposit_view(db, deposit_id, actor)
        remember(db, who, scope, key, fp, result)
        db.commit()
        return result


@app.post("/api/deposits/{deposit_id}/cancel")
def cancel(deposit_id: str, actor=Depends(customer)):
    with connection() as db:
        lock(db)
        deposit = get_deposit(db, deposit_id, actor)
        if deposit["status"] not in ("DRAFT", "NEEDS_REVIEW", "READY_CONFIRM"):
            raise HTTPException(409, "Sesi sudah ditutup.")
        db.execute("UPDATE deposits SET status='CANCELLED' WHERE id=?", (deposit_id,))
        audit(db, f"customer:{actor['principal_id']}", "deposit.cancel", deposit_id)
        event(db, "deposit.updated", deposit_id)
        result = deposit_view(db, deposit_id, actor)
        db.commit()
        return result


@app.get("/api/deposits/{deposit_id}/receipt")
def receipt(deposit_id: str, actor=Depends(principal)):
    with connection() as db:
        result = deposit_view(db, deposit_id, actor)
        if result["status"] != "COMPLETED":
            raise HTTPException(409, "Bukti belum tersedia.")
        return result


@app.get("/api/staff/transactions")
def transactions(actor=Depends(staff)):
    with connection() as db:
        return [dict(row) for row in db.execute("""SELECT t.*, c.code customer_code,c.name customer_name
            FROM transactions t JOIN customers c ON c.id=t.customer_id
            ORDER BY t.completed_at DESC LIMIT 200""")]


@app.get("/api/staff/reports/export")
def export(actor=Depends(staff)):
    import csv
    output = io.StringIO()
    writer = csv.writer(output)
    writer.writerow(["Kode bukti", "ID nasabah", "Gram", "Nilai simulasi Rp", "Waktu"])
    with connection() as db:
        for row in db.execute("""SELECT t.receipt_code,c.code,t.total_grams,t.total_amount,t.completed_at
            FROM transactions t JOIN customers c ON c.id=t.customer_id ORDER BY t.completed_at DESC"""):
            writer.writerow(tuple(row))
    return Response(output.getvalue(), media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": "attachment; filename=sitara-laporan-simulasi.csv"})


@app.get("/api/staff/overview")
def overview(actor=Depends(staff)):
    with connection() as db:
        return {
            "customers": db.execute("SELECT COUNT(*) FROM customers").fetchone()[0],
            "cards_pending": db.execute("SELECT COUNT(*) FROM customers WHERE card_status='NOT_PRINTED'").fetchone()[0],
            "reviews": db.execute("SELECT COUNT(*) FROM items WHERE status='NEEDS_REVIEW'").fetchone()[0],
            "transactions": db.execute("SELECT COUNT(*) FROM transactions").fetchone()[0],
            "total_grams": int(db.execute("SELECT COALESCE(SUM(total_grams),0) FROM transactions").fetchone()[0]),
            "total_amount": int(db.execute("SELECT COALESCE(SUM(total_amount),0) FROM transactions").fetchone()[0]),
            "mode": "SIMULATION",
        }


@app.get("/api/devices/status")
def devices(actor=Depends(principal)):
    with connection() as db:
        scenario = dict(db.execute("SELECT * FROM simulation WHERE id=1").fetchone())
    return {
        "mode": "SIMULATION",
        "simulator_connected": bool(scenario["connected"]),
        "platform_empty": bool(scenario["platform_empty"]),
        "stable": bool(scenario["stable"]),
        "raw_counts": scenario["raw_counts"],
        "filtered_counts": scenario["filtered_counts"],
        "hardware": "NOT_CONNECTED",
        "hardware_calibrated": False,
        "ai_hardware": "NOT_CONNECTED",
        "camera_hardware": "NOT_CONNECTED",
        "updated_at": now(),
    }


@app.get("/api/events")
async def events(after: int = Query(0, ge=0), actor=Depends(principal)):
    async def stream():
        cursor = after
        while True:
            with connection() as db:
                valid = db.execute(
                    "SELECT 1 FROM auth_sessions WHERE token_hash=? AND revoked=0 AND expires_at>?",
                    (actor["token_hash"], now()),
                ).fetchone()
                if not valid:
                    break
                if actor["role"] == "staff":
                    rows = db.execute("SELECT * FROM events WHERE id>? ORDER BY id LIMIT 50", (cursor,)).fetchall()
                else:
                    rows = db.execute("""SELECT e.* FROM events e
                        WHERE e.id>? AND (
                        (e.kind='customer.created' AND e.entity_id=?)
                        OR (e.kind='card.updated' AND e.entity_id=?)
                        OR (e.kind IN ('deposit.updated','review.requested','review.resolved','transaction.completed','capture.created')
                            AND e.entity_id IN (SELECT id FROM deposits WHERE customer_id=?))
                        OR e.kind IN ('category.updated','simulation.updated'))
                        ORDER BY e.id LIMIT 50""",
                        (cursor, str(actor["principal_id"]), str(actor["principal_id"]), actor["principal_id"])).fetchall()
            for row in rows:
                cursor = row["id"]
                yield f"id: {cursor}\nevent: change\ndata: {json.dumps({'kind': row['kind'], 'entity_id': row['entity_id']})}\n\n"
            yield ": keepalive\n\n"
            await asyncio.sleep(2)
    return StreamingResponse(stream(), media_type="text/event-stream")


DIST = Path(__file__).resolve().parent.parent / "dist"
if DIST.exists():
    app.mount("/assets", StaticFiles(directory=DIST / "assets"), name="assets")

    @app.get("/{path:path}", include_in_schema=False)
    def spa(path: str):
        requested = DIST / path
        if path and requested.is_file() and requested.resolve().is_relative_to(DIST.resolve()):
            return FileResponse(requested)
        return FileResponse(DIST / "index.html")
