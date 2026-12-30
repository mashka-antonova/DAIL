"""Exact totals without a many-to-many join or a positional match across uploads."""

from contextlib import contextmanager
from tempfile import TemporaryDirectory

import duckdb

from server.core.errors import Problem

from .model import PAGE

# Reject unsupported formats instead of allowing CAST to silently round them.
# At most a million rows per side. Summing 22 integer digits and 8 fractional
# digits, even with opposite signs in the two sources, fits DECIMAL(38, 8).
_NUMBER = r"[+-]?([0-9]+|[0-9]{1,3}( [0-9]{3})+)([.,][0-9]{1,8})?"
_SPACE = r"[\s\p{Zs}]"


def _entries(source, table, sign):
    first = source.keys[0]
    second = source.keys[1] if len(source.keys) == 2 else "''"
    missing = " OR ".join(f"regexp_full_match({k}, '{_SPACE}*')" for k in source.keys)
    # Rows without a complete key must not be paired, even with each other.
    return f"""
        SELECT {first} AS k1, {second} AS k2,
               {sign} * (file_row_number + 1) AS ref,
               CASE WHEN {missing} THEN ref ELSE 0 END AS isolated,
               {source.amount} AS original,
               trim(regexp_replace(original, '{_SPACE}', ' ', 'g')) AS cleaned,
               CASE WHEN regexp_full_match(cleaned, '{_NUMBER}')
                    THEN try_cast(replace(replace(cleaned, ' ', ''), ',', '.')
                                  AS DECIMAL(30, 8)) END AS amount
        FROM {table}
    """


# Count and sum each source independently per key. A missing side contributes
# zero to the difference. Unknown amounts are always flagged as incomplete.
_GROUPS = """
    CREATE TEMP TABLE groups_by_key AS
    WITH totals AS (
        SELECT k1, k2, isolated, max(ref) AS anchor,
               count(*) FILTER (ref > 0) AS nl, count(*) FILTER (ref < 0) AS nr,
               count(*) FILTER (amount IS NULL) AS invalid,
               coalesce(sum(amount) FILTER (ref > 0), 0) AS a,
               coalesce(sum(amount) FILTER (ref < 0), 0) AS b
        FROM entries GROUP BY k1, k2, isolated
    )
    SELECT *, a - b AS delta,
           CASE WHEN isolated <> 0 THEN 'missing_key'
                WHEN invalid > 0 THEN 'invalid_amount'
                WHEN nr = 0 THEN 'left_only'
                WHEN nl = 0 THEN 'right_only'
                WHEN a <> b THEN 'amount'
                WHEN nl <> nr THEN 'count'
                ELSE 'same' END AS reason
    FROM totals
"""


@contextmanager
def session(catalog, project, pair, *, aggregate=True):
    left, right = pair.resolve(catalog, project)
    with TemporaryDirectory(prefix="dail-reconcile-") as work:
        options = {
            "threads": 2,
            "memory_limit": "384MB",
            "temp_directory": work,
            "autoinstall_known_extensions": False,
            "autoload_known_extensions": False,
        }
        try:
            with duckdb.connect(config=options) as db:
                db.read_parquet(str(left), file_row_number=True).create_view("first_report")
                db.read_parquet(str(right), file_row_number=True).create_view("second_report")
                db.execute(
                    "CREATE TEMP VIEW entries AS "
                    + _entries(pair.left, "first_report", 1)
                    + " UNION ALL "
                    + _entries(pair.right, "second_report", -1)
                )
                if aggregate:
                    db.execute(_GROUPS)
                yield db
        except duckdb.Error as exc:
            raise Problem("analysis_failed") from exc


def _text(value):
    """JSON decimals stay strings all the way to the browser and CSV."""
    whole, _, digits = format(value, "f").partition(".")
    return (whole + "." + digits.rstrip("0")).rstrip(".")


def summary(db):
    first, second, difference, invalid, repeated, matched = db.execute("""
        SELECT coalesce(sum(a), 0), coalesce(sum(b), 0), coalesce(sum(delta), 0),
               coalesce(sum(invalid), 0), count(*) FILTER (nl > 1 OR nr > 1),
               count(*) FILTER (nl > 0 AND nr > 0)
        FROM groups_by_key
    """).fetchone()
    groups = db.execute("""
        SELECT reason, count(*), sum(delta) FROM groups_by_key GROUP BY reason
        ORDER BY abs(sum(delta)) DESC, reason
    """).fetchall()
    return {
        "left": _text(first),
        "right": _text(second),
        "difference": _text(difference),
        "invalid": invalid,
        "repeated": repeated,
        "matched": matched,
        "same": next((n for reason, n, _ in groups if reason == "same"), 0),
        "issues": sum(n for reason, n, _ in groups if reason != "same"),
        "reasons": [
            {"reason": reason, "count": n, "difference": _text(delta)}
            for reason, n, delta in groups
            if reason != "same"
        ],
    }


def page(db, body):
    rows = db.execute(
        """SELECT left(k1, 512), left(k2, 512), length(k1)>512 OR length(k2)>512,
                  anchor, reason, nl, nr, a, b, delta, invalid
           FROM groups_by_key WHERE reason <> 'same' AND (? IS NULL OR reason = ?)
           ORDER BY abs(delta) DESC, anchor DESC LIMIT ? OFFSET ?""",
        [body.reason, body.reason, PAGE, body.offset],
    ).fetchall()
    return [
        {
            "keys": [k1, k2][: len(body.left.keys)],
            "truncated": truncated,
            "anchor": anchor,
            "reason": reason,
            "leftCount": nl,
            "rightCount": nr,
            "left": _text(a),
            "right": _text(b),
            "difference": _text(delta),
            "invalid": invalid,
        }
        for k1, k2, truncated, anchor, reason, nl, nr, a, b, delta, invalid in rows
    ]


def records(db, body):
    match = db.execute(
        "SELECT k1, k2, isolated FROM entries WHERE ref = ?", [body.anchor]
    ).fetchone()
    if not match:
        raise Problem("not_found", 404)
    rows = db.execute(
        """SELECT ref, left(original, 512), length(original)>512, amount
           FROM entries WHERE k1=? AND k2=? AND isolated=?
           ORDER BY ref < 0, abs(ref) LIMIT ? OFFSET ?""",
        [*match, PAGE, body.offset],
    ).fetchall()
    return [
        {
            "side": 1 if ref > 0 else 2,
            "record": abs(ref),
            "original": raw,
            "truncated": truncated,
            "amount": _text(value) if value is not None else None,
        }
        for ref, raw, truncated, value in rows
    ]
