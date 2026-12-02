from db import PgCursor, _pg_row_factory


class Description:
    def __init__(self, name):
        self.name = name


class FakeCursor:
    description = [Description("id"), Description("label")]

    def __init__(self, rows):
        self.rows = iter(rows)

    def __iter__(self):
        return self

    def __next__(self):
        return next(self.rows)

    def fetchone(self):
        return next(self.rows, None)

    def fetchall(self):
        return list(self.rows)


def test_pg_cursor_supports_iteration_and_mapping_rows():
    make_row = _pg_row_factory(FakeCursor([]))
    cursor = PgCursor(FakeCursor([(1, "Kardus"), (2, "Kaleng")]))
    rows = [make_row(raw) for raw in cursor]
    assert [dict(row) for row in rows] == [
        {"id": 1, "label": "Kardus"}, {"id": 2, "label": "Kaleng"},
    ]
    assert rows[0][0] == 1


def test_pg_cursor_fetchone_and_fetchall_return_mapped_rows():
    make_row = _pg_row_factory(FakeCursor([]))
    one = PgCursor(FakeCursor([(1, "Kardus")]))
    assert dict(make_row(one.fetchone())) == {"id": 1, "label": "Kardus"}
    many = PgCursor(FakeCursor([(2, "Kaleng"), (3, "Kertas")]))
    assert [dict(make_row(row)) for row in many.fetchall()] == [
        {"id": 2, "label": "Kaleng"}, {"id": 3, "label": "Kertas"},
    ]


def test_pg_row_factory_handles_commands_without_rows():
    class CommandCursor:
        description = None

    assert _pg_row_factory(CommandCursor())(()) == ()
