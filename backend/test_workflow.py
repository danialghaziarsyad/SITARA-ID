import importlib
import os
from urllib.parse import parse_qs, urlencode, urlsplit, urlunsplit

import psycopg
import pytest
from fastapi.testclient import TestClient


@pytest.fixture
def system(tmp_path, monkeypatch):
    production_url = os.environ.get("DATABASE_URL", "").strip()
    test_url = os.environ.get("SITARA_TEST_DATABASE_URL", "").strip() or production_url
    if not production_url or not test_url:
        pytest.fail("DATABASE_URL wajib diatur untuk workflow test PostgreSQL.", pytrace=False)

    production = urlsplit(production_url)
    test = urlsplit(test_url)
    same_db = (test.hostname, test.path) == (production.hostname, production.path)
    if test.hostname and test.hostname.endswith("pooler.supabase.com"):
        test_ref = test.username.partition(".")[2] if test.username and test.username.startswith("postgres.") else None
        production_ref = production.username.partition(".")[2] if production.username and production.username.startswith("postgres.") else None
        if test_ref and production_ref and test_ref != production_ref:
            same_db = False
    if same_db:
        query = parse_qs(test.query, keep_blank_values=True)
        options = query.get("options", [""])[0]
        if "search_path=sitara_test" not in options:
            options = (options + " -csearch_path=sitara_test").strip()
            query["options"] = [options]
            test_url = urlunsplit((test.scheme, test.netloc, test.path, urlencode(query, doseq=True), test.fragment))
        with psycopg.connect(production_url, autocommit=True, connect_timeout=10) as admin:
            admin.execute('CREATE SCHEMA IF NOT EXISTS "sitara_test"')

    monkeypatch.setenv("SITARA_TEST_DATABASE_URL", test_url)
    monkeypatch.setenv("SITARA_TESTING", "1")
    monkeypatch.setenv("SITARA_TEST_SCHEMA", "sitara_test" if same_db else "")
    monkeypatch.setenv("SITARA_STAFF_USER", "petugas_demo")
    monkeypatch.setenv("SITARA_STAFF_PASSWORD", "rahasia-demo-test")
    import db
    import main
    with db.connection() as conn:
        schema = conn.execute("SELECT current_schema() AS schema").fetchone()["schema"]
        assert schema == ("sitara_test" if same_db else "public")
    db.migrate()
    with db.connection() as conn:
        conn.execute("TRUNCATE events,audit_events,wallet_ledger,transactions,reviews,items,captures,deposits,cards,auth_sessions,login_attempts,idempotency,registration_limits,customers,staff,categories CASCADE")
        conn.execute("DELETE FROM simulation")
        conn.execute("INSERT INTO simulation(id) VALUES(1)")
    with TestClient(main.app) as client:
        staff_login = client.post("/api/auth/staff/login", json={"username": "petugas_demo", "password": "rahasia-demo-test"})
        assert staff_login.status_code == 200, staff_login.text
        staff = {"Authorization": "Bearer " + staff_login.json()["token"]}
        for name, price in [("Plastik demo", 2000), ("Kertas demo", 1000)]:
            assert client.post("/api/staff/categories", json={"label": name, "price_per_kg": price}, headers=staff).status_code == 200
        yield client, staff


def register(client, name="Andi", contact=None, key="register-unique-001"):
    response = client.post("/api/customers/register", json={
        "name": name, "contact": contact, "pin": "123456", "consent": True,
    }, headers={"Idempotency-Key": key})
    assert response.status_code == 200, response.text
    data = response.json()
    return data, {"Authorization": "Bearer " + data["token"]}


def scenario(client, staff, **changes):
    current = client.get("/api/staff/simulation", headers=staff).json()
    current.update(changes)
    response = client.put("/api/staff/simulation", json=current, headers=staff)
    assert response.status_code == 200, response.text


def test_categories_endpoint_iterates_postgres_cursor_and_maps_rows(system):
    client, staff = system
    response = client.get("/api/categories", headers=staff)
    assert response.status_code == 200, response.text
    rows = response.json()
    assert [row["label"] for row in rows] == ["Kertas demo", "Plastik demo"]
    assert all({"id", "label", "price_per_kg", "active"} <= row.keys() for row in rows)


def capture_item(client, auth, deposit_id, key):
    captured = client.post(f"/api/deposits/{deposit_id}/capture", headers=auth)
    assert captured.status_code == 200, captured.text
    result = client.post(f"/api/deposits/{deposit_id}/items?capture_id={captured.json()['id']}",
                         headers={**auth, "Idempotency-Key": key})
    return captured, result


def test_capture_accepts_real_classification_but_uses_simulated_weight(system):
    client, staff = system
    _, auth = register(client)
    category = client.get("/api/categories", headers=auth).json()[0]
    deposit = client.post("/api/deposits", headers=auth).json()
    scenario(client, staff, category_id=category["id"], grams=640, stable=True, platform_empty=False)

    response = client.post(
        f"/api/deposits/{deposit['id']}/capture",
        json={"label": category["label"], "confidence": 0.937},
        headers=auth,
    )

    assert response.status_code == 200, response.text
    captured = response.json()
    assert captured["label"] == category["label"]
    assert captured["confidence"] == 0.937
    assert captured["grams"] == 640


def test_registration_login_cards_and_permissions(system):
    client, staff = system
    data, auth = register(client, contact="a@example.test")
    repeated = client.post("/api/customers/register", json={
        "name": "Andi", "contact": "a@example.test", "pin": "123456", "consent": True,
    }, headers={"Idempotency-Key": "register-unique-001"})
    assert repeated.json()["customer"]["code"] == data["customer"]["code"]
    another, another_auth = register(client, name="Andi", key="register-unique-002")
    assert another["customer"]["code"] != data["customer"]["code"]
    assert data["customer"]["status"] == "ACTIVE"
    assert data["customer"]["card_status"] == "NOT_PRINTED"
    assert data["customer"]["qr_image"].startswith("data:image/png;base64,")
    assert client.get("/api/staff/customers", headers=auth).status_code == 403
    assert client.get("/api/staff/customers", headers=staff).status_code == 200
    assert client.post("/api/auth/customer/login", json={"identifier": data["customer"]["qr"], "pin": "000000"}).status_code == 401
    assert client.post("/api/auth/customer/login", json={"identifier": data["customer"]["qr"], "pin": "123456"}).status_code == 200
    printed = client.post(f"/api/staff/customers/{data['customer']['id']}/card/mark-printed", headers=staff)
    assert printed.json()["card_status"] == "PRINTED"
    assert printed.json()["qr"] == data["customer"]["qr"]
    rotated = client.post(f"/api/staff/customers/{data['customer']['id']}/card/rotate", headers=staff).json()
    assert rotated["qr"] != printed.json()["qr"]
    assert client.post("/api/auth/customer/login", json={"identifier": printed.json()["qr"], "pin": "123456"}).status_code == 401
    assert client.post("/api/auth/customer/login", json={"identifier": rotated["qr"], "pin": "123456"}).status_code == 200
    first_session = client.post("/api/deposits", headers=auth).json()
    assert client.get(f"/api/deposits/{first_session['id']}", headers=another_auth).status_code == 404
    assert client.post("/api/auth/logout", headers=auth).status_code == 200
    assert client.get("/api/auth/me", headers=auth).status_code == 401


def test_multi_item_atomic_confirm_and_restart(system):
    client, staff = system
    data, auth = register(client)
    category = client.get("/api/categories", headers=auth).json()[0]
    deposit = client.post("/api/deposits", headers=auth).json()
    scenario(client, staff, category_id=category["id"], confidence=.90, grams=500, stable=True, platform_empty=False)
    captured, first = capture_item(client, auth, deposit["id"], "capture-item-001")
    assert first.status_code == 200, first.text
    assert first.json()["items"][0]["status"] == "VALIDATED"
    assert first.json()["items"][0]["amount"] == category["price_per_kg"] // 2
    assert client.post(f"/api/deposits/{deposit['id']}/capture", headers=auth).status_code == 409
    same = client.post(f"/api/deposits/{deposit['id']}/items?capture_id={captured.json()['id']}",
                       headers={**auth, "Idempotency-Key": "capture-item-001"})
    assert same.status_code == 200
    scenario(client, staff, platform_empty=True)
    assert client.post(f"/api/deposits/{deposit['id']}/platform-clear", headers=auth).status_code == 200
    scenario(client, staff, platform_empty=False, grams=250)
    _, second = capture_item(client, auth, deposit["id"], "capture-item-002")
    assert second.status_code == 200
    assert second.json()["total_amount"] == category["price_per_kg"] * 3 // 4
    revision = second.json()["revision"]
    headers = {**auth, "Idempotency-Key": "confirm-final-001"}
    result = client.post(f"/api/deposits/{deposit['id']}/confirm", json={"revision": revision}, headers=headers)
    assert result.status_code == 200, result.text
    assert result.json()["status"] == "COMPLETED"
    again = client.post(f"/api/deposits/{deposit['id']}/confirm", json={"revision": revision}, headers=headers)
    assert again.json()["receipt"] == result.json()["receipt"]
    conflict = client.post(f"/api/deposits/{deposit['id']}/confirm", json={"revision": revision + 1}, headers=headers)
    assert conflict.status_code == 409
    with __import__("db").connection() as db:
        assert db.execute("SELECT COUNT(*) FROM transactions").fetchone()[0] == 1
        assert db.execute("SELECT COUNT(*) FROM wallet_ledger").fetchone()[0] == 1
    assert client.get("/api/auth/me", headers=auth).json()["customer"]["balance"] == category["price_per_kg"] * 3 // 4
    assert client.get("/api/staff/overview", headers=staff).json()["transactions"] == 1
    assert client.get("/api/staff/transactions", headers=staff).json()[0]["total_amount"] == category["price_per_kg"] * 3 // 4
    assert client.get("/api/deposits/" + deposit["id"] + "/receipt", headers=auth).status_code == 200
    __import__("db").migrate()
    assert client.get("/api/auth/me", headers=auth).json()["customer"]["balance"] == category["price_per_kg"] * 3 // 4


def test_review_invalid_weight_and_price_snapshot(system):
    client, staff = system
    _, auth = register(client)
    categories = client.get("/api/categories", headers=auth).json()
    deposit = client.post("/api/deposits", headers=auth).json()
    scenario(client, staff, category_id=categories[0]["id"], confidence=.89, grams=500, stable=False, platform_empty=False)
    _, invalid = capture_item(client, auth, deposit["id"], "unstable-001")
    assert invalid.status_code == 409
    scenario(client, staff, stable=True)
    _, review = capture_item(client, auth, deposit["id"], "review-item-001")
    assert review.status_code == 200
    assert review.json()["status"] == "NEEDS_REVIEW"
    assert client.post(f"/api/deposits/{deposit['id']}/confirm", json={"revision": 1},
                       headers={**auth, "Idempotency-Key": "confirm-review-001"}).status_code == 409
    item = client.get("/api/staff/reviews", headers=staff).json()[0]
    assert item["confidence"] == .89
    verified = client.post(f"/api/staff/reviews/{item['id']}/resolve",
        json={"action": "verify", "reason": "Kategori cocok"}, headers=staff)
    assert verified.status_code == 200
    assert verified.json()["items"][0]["review_state"] == "STAFF_VERIFIED"
    assert verified.json()["items"][0]["confidence"] == .89
    assert client.post(f"/api/deposits/{deposit['id']}/confirm", json={"revision": 1},
        headers={**auth, "Idempotency-Key": "stale-revision-001"}).status_code == 409
    price_change = client.patch(f"/api/staff/categories/{categories[0]['id']}",
        json={"label": categories[0]["label"], "price_per_kg": 9999, "active": True}, headers=staff)
    assert price_change.status_code == 200
    result = client.post(f"/api/deposits/{deposit['id']}/confirm",
        json={"revision": verified.json()["revision"]}, headers={**auth, "Idempotency-Key": "confirm-reviewed-001"})
    assert result.status_code == 200
    assert result.json()["receipt"]["total_amount"] == categories[0]["price_per_kg"] // 2


def test_unknown_correction_and_cancel(system):
    client, staff = system
    _, auth = register(client)
    category = client.get("/api/categories", headers=auth).json()[0]
    deposit = client.post("/api/deposits", headers=auth).json()
    scenario(client, staff, category_id=None, confidence=.91, grams=600, platform_empty=False)
    _, review = capture_item(client, auth, deposit["id"], "unknown-item-001")
    assert review.json()["status"] == "NEEDS_REVIEW"
    item = review.json()["items"][0]
    assert client.post(f"/api/staff/reviews/{item['id']}/resolve",
        json={"action": "verify", "reason": "Sesuai"}, headers=staff).status_code == 422
    corrected = client.post(f"/api/staff/reviews/{item['id']}/resolve",
        json={"action": "correct", "category_id": category["id"], "reason": "Pemeriksaan visual"}, headers=staff)
    assert corrected.status_code == 200
    assert corrected.json()["items"][0]["review_state"] == "STAFF_CORRECTED"
    cancelled = client.post(f"/api/deposits/{deposit['id']}/cancel", headers=auth)
    assert cancelled.json()["status"] == "CANCELLED"
    assert client.get("/api/auth/me", headers=auth).json()["customer"]["balance"] == 0
    assert client.get("/api/deposits/" + deposit["id"] + "/receipt", headers=auth).status_code == 409


def test_controlled_failure_retry_and_concurrent_confirm(system):
    from concurrent.futures import ThreadPoolExecutor
    client, staff = system
    _, auth = register(client)
    category = client.get("/api/categories", headers=auth).json()[0]
    deposit = client.post("/api/deposits", headers=auth).json()
    scenario(client, staff, category_id=category["id"], confidence=.91, grams=400,
             stable=True, platform_empty=False, fail_next_confirm=True)
    _, item = capture_item(client, auth, deposit["id"], "fail-test-item")
    revision = item.json()["revision"]
    key = {**auth, "Idempotency-Key": "fail-test-confirm"}
    first = client.post(f"/api/deposits/{deposit['id']}/confirm", json={"revision": revision}, headers=key)
    assert first.status_code == 503
    with __import__("db").connection() as db:
        assert db.execute("SELECT COUNT(*) FROM transactions").fetchone()[0] == 0
        assert db.execute("SELECT COUNT(*) FROM wallet_ledger").fetchone()[0] == 0
    def submit():
        return client.post(f"/api/deposits/{deposit['id']}/confirm", json={"revision": revision}, headers=key)
    with ThreadPoolExecutor(max_workers=2) as executor:
        results = list(executor.map(lambda _: submit(), range(2)))
    assert [result.status_code for result in results] == [200, 200]
    assert results[0].json()["receipt"] == results[1].json()["receipt"]
    with __import__("db").connection() as db:
        assert db.execute("SELECT COUNT(*) FROM transactions").fetchone()[0] == 1
        assert db.execute("SELECT COUNT(*) FROM wallet_ledger").fetchone()[0] == 1


@pytest.mark.parametrize("grams,stable", [(0, True), (-1, True), (500, False)])
def test_invalid_weight_cannot_be_reviewed_into_transaction(system, grams, stable):
    client, staff = system
    _, auth = register(client)
    category = client.get("/api/categories", headers=auth).json()[0]
    deposit = client.post("/api/deposits", headers=auth).json()
    scenario(client, staff, category_id=category["id"], grams=grams, stable=stable, platform_empty=False)
    _, result = capture_item(client, auth, deposit["id"], "invalid-weight-item")
    assert result.status_code == 409
    assert client.get("/api/staff/reviews", headers=staff).json() == []
    assert client.get("/api/deposits/" + deposit["id"], headers=auth).json()["items"] == []


def test_staff_rejection_and_login_limit(system):
    client, staff = system
    data, auth = register(client)
    for _ in range(5):
        response = client.post("/api/auth/customer/login", json={"identifier": data["customer"]["code"], "pin": "000000"})
        assert response.status_code == 401
    assert client.post("/api/auth/customer/login", json={
        "identifier": data["customer"]["code"], "pin": "123456",
    }).status_code == 429
    category = client.get("/api/categories", headers=auth).json()[0]
    deposit = client.post("/api/deposits", headers=auth).json()
    scenario(client, staff, category_id=category["id"], confidence=.89, platform_empty=False)
    _, review = capture_item(client, auth, deposit["id"], "reject-item-001")
    item = review.json()["items"][0]
    rejected = client.post(f"/api/staff/reviews/{item['id']}/resolve",
        json={"action": "reject", "reason": "Kategori tidak sesuai"}, headers=staff)
    assert rejected.status_code == 200
    assert rejected.json()["status"] == "REJECTED"
    assert client.get("/api/auth/me", headers=auth).json()["customer"]["balance"] == 0
