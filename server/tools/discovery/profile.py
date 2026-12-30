"""Screen fields on a bounded sample. All published figures use the full snapshot."""

from collections import Counter
from dataclasses import dataclass, field
from random import Random

from server.core.privacy import private
from server.core.sql_values import as_date, as_number, clean_text, is_filled
from server.quality.formats import identifier

PROBE_ROWS = 2048
PROBE_FIELDS = 32
MAX_GROUPS = 32


@dataclass
class Fields:
    sample_size: int
    names: dict[str, str]
    groups: list[str] = field(default_factory=list)
    measures: list[str] = field(default_factory=list)
    missing: list[str] = field(default_factory=list)
    date: str | None = None

    def select(self) -> str:
        # Use physical names generated here, never interpolate CSV headings or values.
        parts = [f"nullif({clean_text(c)}, '') AS {c}" for c in self.groups]
        parts += [f"{as_number(c)}::DOUBLE AS {c}" for c in self.measures]
        parts += [f"NOT {is_filled(c)} AS blank_{c}" for c in self.missing]
        if self.date:
            parts.append(f"strftime({as_date(self.date)}, '%Y-%m') AS calendar_month")
        return ", ".join(parts)


def _candidates(data: dict) -> dict[str, str]:
    protected = set(data["sensitiveColumns"])
    names = Counter(c.strip() for c in data["columns"])
    result = {}
    for i, raw in enumerate(data["columns"]):
        name = raw.strip()
        if (
            i not in protected
            and name
            and len(name) <= 96
            and name.isprintable()
            and not private(name)
            and not identifier(name)
            and names[name] == 1
        ):
            result[f"c{i}"] = name
            if len(result) == PROBE_FIELDS:
                break
    return result


def _inspect(c: str) -> str:
    return f"""count({c}), count(DISTINCT {c}), max(length({c})),
        count({as_number(c)}), count({as_date(c)}),
        count(*) FILTER (WHERE regexp_matches({c}, '^0[0-9]+$'))"""


def profile(db, data: dict) -> Fields:
    n = min(data["rows"], PROBE_ROWS)
    fields = Fields(n, _candidates(data))
    if not fields.names or n < 6:
        return fields
    indices = Random(7).sample(range(data["rows"]), n)
    columns = ", ".join(f"nullif({clean_text(c)}, '') AS {c}" for c in fields.names)
    stats = ", ".join(_inspect(c) for c in fields.names)
    row = db.execute(
        f"""WITH probe AS (
            SELECT {columns} FROM src WHERE file_row_number IN (SELECT unnest(?))
        ) SELECT {stats} FROM probe""",
        [indices],
    ).fetchone()
    for i, c in enumerate(fields.names):
        filled, distinct, length, numbers, dates, codes = row[i * 6 : (i + 1) * 6]
        if 0 < filled < n and len(fields.missing) < 8:
            fields.missing.append(c)
        if filled < 3 or distinct < 2:
            continue
        if dates >= 0.9 * filled:
            fields.date = fields.date or c
        elif numbers >= 0.9 * filled:
            if not codes and len(fields.measures) < 5:
                fields.measures.append(c)
        elif distinct <= min(MAX_GROUPS, filled // 2) and length <= 80 and len(fields.groups) < 5:
            fields.groups.append(c)
    return fields
