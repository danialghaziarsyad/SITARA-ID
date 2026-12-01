"""Create initial categories. Existing data is preserved."""
from db import connection, migrate

INITIAL_CATEGORIES = [
    ("Plastik PET", 4500),
    ("Plastik Fleksibel", 500),
    ("Plastik HDPE", 3500),
    ("Botol Kaca", 500),
    ("Kardus", 2200),
    ("Kaleng (Aluminium)", 12000),
]

if __name__ == "__main__":
    migrate()
    with connection() as db:
        for old, new in (("Botol plastik (demo)", "Botol plastik"), ("Kertas (demo)", "Kertas"), ("Kaleng (demo)", "Kaleng")):
            if not db.execute("SELECT 1 FROM categories WHERE label=?", (new,)).fetchone():
                db.execute("UPDATE categories SET label=? WHERE label=?", (new, old))
        for label, price in INITIAL_CATEGORIES:
            db.execute("""INSERT INTO categories(label,price_per_kg,active) VALUES(?,?,1)
                ON CONFLICT(label) DO UPDATE SET price_per_kg=excluded.price_per_kg,active=1""", (label, price))
        db.execute("""UPDATE categories SET active=CASE WHEN label IN
            ('Plastik PET','Plastik Fleksibel','Plastik HDPE','Botol Kaca','Kardus','Kaleng (Aluminium)')
            THEN 1 ELSE 0 END""")
    print("Kategori dan harga SITARA diperbarui.")
