"""Classify batches of *distinct* strings. Keep the raw value and its frequency."""

from collections.abc import Callable
from contextlib import closing

import pyarrow as pa
import pyarrow.compute as pc
from duckdb import DuckDBPyConnection

from server.quality.formats import INVISIBLE, recognize

_BATCH_SIZE = 16_384
_EXAMPLES = 5
# Column order matches the INSERT into _classified. The first two columns
# are supplied by DuckDB and stay untouched for both classification paths.
_FIELDS = pa.schema(
    [
        ("category", pa.string()),
        ("missing", pa.bool_()),
        ("marker", pa.string()),
        ("kind", pa.string()),
        ("fmt", pa.string()),
        ("num", pa.float64()),
        ("iso", pa.string()),
        ("ambiguous", pa.bool_()),
        ("spaces", pa.bool_()),
        ("invisible", pa.bool_()),
        ("folded", pa.string()),
        ("stripped", pa.string()),
    ]
)


def _integer_fields(values: pa.StringArray, markers: pa.StringArray) -> list[pa.Array] | None:
    """Vectorize only unequivocal ASCII integers and zero-padded identifiers.

    Compact dates, numeric missing markers, signs and precision-sensitive
    numbers go through recognize(). One exception sends the whole batch there.
    """
    if len(values) < 1024 or values.null_count:
        return None
    if not pc.all(pc.match_substring_regex(values, "^[0-9]{1,15}$")).as_py():
        return None
    if pc.any(pc.match_substring_regex(values, "^(18|19|20|21)[0-9]{6}$")).as_py():
        return None
    if len(markers) and pc.any(pc.is_in(values, value_set=markers)).as_py():
        return None

    padded = pc.match_substring_regex(values, "^0[0-9]")
    false = pa.repeat(False, len(values))
    absent = pa.nulls(len(values), type=pa.string())
    return [
        pa.repeat("filled", len(values)),
        false,
        absent,
        pc.if_else(padded, "text", "integer"),
        pc.if_else(padded, "000123", "1234"),
        pc.if_else(padded, None, pc.cast(values, pa.float64())),
        absent,
        false,
        false,
        false,
        values,
        absent,
    ]


class _Classifier:
    """Resolve the column's policy once and collect a bounded sample of ambiguous values."""

    def __init__(self, policy: dict):
        self.region = policy["region"]
        self.include = set(policy["include"])
        self.case_sensitive = policy["caseSensitive"]
        # Explicit tokens take precedence over service codes.
        self.markers = {
            self._key(value.strip()): (category, value)
            for category in ("service", "token")
            for value in policy[category + "s"]
        }
        self.numeric_markers = pa.array(
            [key for key in self.markers if key.isascii() and key.isdigit()], type=pa.string()
        )
        self.options: list[tuple[str, tuple[str, ...]]] = []

    def _key(self, trimmed: str) -> str:
        return trimmed if self.case_sensitive else trimmed.casefold()

    def _row(self, value: str) -> tuple:
        trimmed = value.strip()
        if not value:
            category, marker = "empty", None
        elif not trimmed:
            category, marker = "space", None
        else:
            category, marker = self.markers.get(self._key(trimmed), ("filled", None))
        missing = category in self.include
        info = recognize(value, self.region)
        if info.options and not missing and len(value) <= 4096:
            # Keep the lexicographically smallest examples regardless of batch order.
            self.options.append((value, info.options))
            if len(self.options) > 2 * _EXAMPLES:
                self.options = sorted(self.options)[:_EXAMPLES]
        return (
            category,
            missing,
            marker,
            info.kind,
            info.fmt,
            None if missing else info.num,
            None if missing else info.iso,
            bool(info.options),
            bool(trimmed and trimmed != value),
            bool(INVISIBLE.search(value)),
            trimmed.casefold() if trimmed and not missing else None,
            trimmed if trimmed != value else None,
        )

    def classify(self, batch: pa.RecordBatch) -> pa.RecordBatch:
        values = batch.column(0)
        arrays = _integer_fields(values, self.numeric_markers)
        if arrays is None:
            fields = [[] for _ in _FIELDS]
            for value in values.to_pylist():
                for column, cell in zip(fields, self._row(value), strict=True):
                    column.append(cell)
            arrays = [
                pa.array(column, type=field.type)
                for column, field in zip(fields, _FIELDS, strict=True)
            ]
        return pa.record_batch(
            [*batch.columns, *arrays], names=[*batch.schema.names, *_FIELDS.names]
        )


def classify(
    db: DuckDBPyConnection, index: int, policy: dict, on_batch: Callable[[], None]
) -> list[dict]:
    """Materialize one column's dictionary without fetching the full column into Python."""
    classifier = _Classifier(policy)
    query = f"SELECT c{index} AS v,count(*) n FROM src GROUP BY 1"
    # The reader holds the main cursor. A second cursor writes batches atomically.
    with db.cursor() as writer:
        writer.execute("BEGIN")
        writer.execute("""CREATE TABLE _classified(
            v VARCHAR, n BIGINT, category VARCHAR, missing BOOLEAN, marker VARCHAR,
            kind VARCHAR, fmt VARCHAR, num DOUBLE, iso VARCHAR, ambiguous BOOLEAN,
            spaces BOOLEAN, invisible BOOLEAN, folded VARCHAR, stripped VARCHAR)""")
        with closing(db.sql(query).to_arrow_reader(_BATCH_SIZE)) as reader:
            for batch in reader:
                on_batch()
                writer.register("_batch", classifier.classify(batch))
                try:
                    writer.execute("INSERT INTO _classified FROM _batch")
                finally:
                    writer.unregister("_batch")
        writer.execute("COMMIT")
    return [
        {"value": value, "choices": list(choices)}
        for value, choices in sorted(classifier.options)[:_EXAMPLES]
    ]
