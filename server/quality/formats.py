"""Pure, non-mutating recognition of CSV values and database-friendly headers."""

import re
import unicodedata
from collections import Counter
from datetime import UTC, date, datetime, time
from decimal import Decimal, InvalidOperation
from math import isfinite
from typing import NamedTuple

# Match str.strip() in the profiler, DuckDB duplicate checks and Arrow preparation.
# Includes non-breaking spaces, NEXT LINE and the four ASCII record separators.
WHITESPACE = "".join(chr(i) for i in range(0x3100) if chr(i).isspace())

# Conservative portability checks, not a validator for a particular SQL dialect.
# https://www.postgresql.org/docs/current/sql-keywords-appendix.html
# https://www.postgresql.org/docs/current/sql-syntax-lexical.html
_RESERVED_WORDS = """
all analyse analyze and any array as asc asymmetric authorization binary both case cast check
collate collation column concurrently constraint create cross current_catalog current_date
current_role current_time current_timestamp current_user default deferrable desc distinct do
else end except false fetch for foreign freeze from full grant group having ilike in initially
inner intersect into is isnull join lateral leading left like limit localtime localtimestamp
natural not notnull null offset on only or order outer overlaps placing primary references
returning right select session_user similar some symmetric table tablesample then to trailing
true union unique user using variadic verbose when where window with add alter bigint boolean
by char commit connection count database date day decimal delete double drop exists external
float function hour index insert int integer interval key match merge minute month numeric
over precision procedure rank real recursive replace revoke role row rows schema search second
set smallint start system time timestamp trigger truncate type update value values varchar
view year
"""
_RESERVED = frozenset(_RESERVED_WORDS.split())
INVISIBLE = re.compile(
    r"[\x00-\x1f\x7f-\xa0\xad\u034f\u061c\u1680\u180e\u2000-\u200f\u2028-\u202f"
    r"\u205f-\u206f\u3000\ufeff]"
)
_BOUNDARY = re.compile(r"(?<=[a-zа-яё0-9])(?=[A-ZА-ЯЁ])|(?<=[A-ZА-ЯЁ])(?=[A-ZА-ЯЁ][a-zа-яё])")
_GENERIC = re.compile(
    r"(?:unnamed|column|col|field|столбец|поле|безназвания)[\s_:.-]*\d*", re.IGNORECASE
)
_IDENT = {
    "id",
    "key",
    "uuid",
    "uid",
    "guid",
    "email",
    "sku",
    "upc",
    "phone",
    "code",
    "postcode",
    "код",
    "инн",
    "телефон",
    "индекс",
    "номер",
    "ид",
    "идентификатор",
    "ключ",
    "артикул",
}


def words(name: str) -> list[str]:
    spaced = _BOUNDARY.sub(" ", unicodedata.normalize("NFKC", name))
    return re.findall(r"[^\W_]+", spaced.lower())


def identifier(name: str) -> bool:
    return bool(_IDENT.intersection(words(name)))


def header_style(name: str) -> str:
    if "_" in name:
        return "snake" if name.islower() else "upper" if name.isupper() else "mixed"
    if "-" in name:
        return "kebab"
    if any(c.isspace() for c in name):
        return "spaced"
    if len(words(name)) > 1:
        return "pascal" if name[0].isupper() else "camel"
    return "simple"


def headers(names: list[str], style: str) -> list[dict]:
    styles = [header_style(name.strip()) for name in names]
    mixed = len(set(styles) - {"simple"}) > 1
    result = []
    parts_by_name = [words(name) for name in names]
    normalized = ["".join(parts) for parts in parts_by_name]
    lower = [name.casefold() for name in names]
    raw_counts = Counter(names)
    lower_counts = Counter(lower)
    normalized_counts = Counter(normalized)
    for i, raw in enumerate(names):
        parts = parts_by_name[i] or ["field", str(i + 1)]
        if parts[0][0].isdigit():
            parts.insert(0, "field")
        warnings = []
        if not raw.strip():
            warnings.append("empty")
        if raw_counts[raw] > 1:
            warnings.append("duplicate")
        if raw.strip() != raw:
            warnings.append("spaces")
        if re.search(r"\s{2,}", raw):
            warnings.append("repeated")
        if lower_counts[lower[i]] > 1:
            warnings.append("case")
        if normalized_counts[normalized[i]] > 1:
            warnings.append("collision")
        if (mixed and styles[i] != "simple") or styles[i] == "mixed":
            warnings.append("style")
        if re.search(r"[^\w\s]", raw):
            warnings.append("special")
        if INVISIBLE.search(raw):
            warnings.append("invisible")
        if re.search("[а-яё]", raw, re.IGNORECASE) and re.search("[a-z]", raw, re.IGNORECASE):
            warnings.append("scripts")
        if _GENERIC.fullmatch(raw.strip()):
            warnings.append("generic")
        if raw.strip().casefold() in _RESERVED:
            warnings.append("reserved")
        if not raw.isidentifier() or len(raw.encode()) > 63:
            warnings.append("database")
        if "_".join(parts) in _RESERVED:
            parts.append("field")
        if style in {"camelCase", "camel"}:
            suggestion = parts[0] + "".join(p.capitalize() for p in parts[1:])
        elif style in {"PascalCase", "pascal"}:
            suggestion = "".join(p.capitalize() for p in parts)
        else:
            suggestion = "_".join(parts)
        suggestion = suggestion.encode()[:63].decode(errors="ignore").rstrip("_")
        result.append({"suggestion": suggestion, "warnings": warnings})
    folded = [h["suggestion"].casefold() for h in result]
    suggested_counts = Counter(folded)
    for h, candidate in zip(result, folded, strict=True):
        if suggested_counts[candidate] > 1 and "collision" not in h["warnings"]:
            h["warnings"].append("collision")
    return result


class Value(NamedTuple):
    kind: str
    fmt: str
    num: float | None = None
    iso: str | None = None
    options: tuple[str, ...] = ()


TEXT = Value("text", "text")
INVALID_DATE = Value("invalid", "invalid date")
INVALID_TIME = Value("invalid", "invalid time")
INVALID_NUMBER = Value("invalid", "invalid number")
LEADING = Value("text", "000123")
_BOOL = {"true", "false", "yes", "no", "да", "нет", "истина", "ложь"}
_MONTHS = {
    item: n + 1
    for n, line in enumerate(
        (
            "jan january янв январь января",
            "feb february фев февр февраль февраля",
            "mar march мар март марта",
            "apr april апр апрель апреля",
            "may май мая",
            "jun june июн июнь июня",
            "jul july июл июль июля",
            "aug august авг август августа",
            "sep sept september сен сент сентябрь сентября",
            "oct october окт октябрь октября",
            "nov november ноя нояб ноябрь ноября",
            "dec december дек декабрь декабря",
        )
    )
    for item in line.split()
}
_TEXT_DATE = re.compile(r"(\d{1,2})\s+([a-zа-яё]+)\.?\s+(\d{4})(?:\s+г\.?)?", re.IGNORECASE)
_MONTH_FIRST = re.compile(r"([a-zа-яё]+)\.?\s+(\d{1,2}),?\s+(\d{4})", re.IGNORECASE)
_DATE = re.compile(r"(\d{1,2})([./-])(\d{1,2})\2(\d{4})")
_ISO = re.compile(r"\d{4}-\d\d-\d\d")
_TIME = re.compile(r"\d\d:\d\d(?::\d\d(?:[.,]\d+)?)?(?:Z|[+-]\d\d:?\d\d)?")
_DT = re.compile(r"(\d{4}-\d\d-\d\d|\d\d\.\d\d\.\d{4})([T ])(.+)")
_NUMBER = re.compile(r"([+-]?)([$€₽£]?)[ ]*(\d[\d,. ]*|[.,]\d+)([eE][+-]?\d+)?[ ]*([%$€₽£]?)")
_GROUPED = re.compile(r"(\d{1,3})([., ])\d{3}(?:\2\d{3})*(?:([.,])\d+)?")
_DECIMAL = re.compile(r"\d*([.,])\d+")


def iso_date(y, m, d):
    try:
        return date(int(y), int(m), int(d)).isoformat()
    except ValueError:
        return None


def temporal(s: str, region: str) -> Value | None:
    if _ISO.fullmatch(s):
        try:
            return Value("date", "YYYY-MM-DD", iso=date.fromisoformat(s).isoformat())
        except ValueError:
            return INVALID_DATE
    match = _DATE.fullmatch(s)
    if match:
        a, sep, b, y = match.groups()
        dmy = iso_date(y, b, a)
        mdy = iso_date(y, a, b) if sep == "/" else None
        if dmy and mdy and dmy != mdy and region == "auto":
            return Value("date", "DD/MM | MM/DD", options=(dmy, mdy))
        if mdy and (not dmy or region == "us"):
            return Value("date", "MM/DD/YYYY", iso=mdy)
        if dmy:
            return Value("date", sep.join(("DD", "MM", "YYYY")), iso=dmy)
        return INVALID_DATE
    if _TIME.fullmatch(s):
        try:
            if re.search(r"[+-]\d\d:?[6-9]\d$", s):
                return INVALID_TIME
            t = time.fromisoformat(s)
            if t.tzinfo:
                stamp = datetime.combine(date(2000, 1, 1), t).astimezone(UTC)
                return Value("time", "ISO 8601 TZ", iso=stamp.timetz().isoformat())
            return Value("time", "HH:MM" if len(s) == 5 else "HH:MM:SS", iso=t.isoformat())
        except ValueError:
            return INVALID_TIME
    match = _DT.fullmatch(s)
    if match:
        d, sep, t = match.groups()
        if not _TIME.fullmatch(t) or re.search(r"[+-]\d\d:?[6-9]\d$", t):
            return INVALID_TIME
        fmt = "YYYY-MM-DD HH:MM:SS"
        if "." in d:
            fmt = "DD.MM.YYYY HH:MM:SS"
            d = "-".join(d.split(".")[::-1])
        try:
            dt = datetime.fromisoformat(d + "T" + t)
            if dt.tzinfo:
                fmt = "ISO 8601 TZ"
                dt = dt.astimezone(UTC)
            elif sep == "T":
                fmt = "ISO 8601"
            return Value("datetime", fmt, iso=dt.isoformat())
        except (ValueError, OverflowError):
            return INVALID_DATE
    match = _TEXT_DATE.fullmatch(s) or _MONTH_FIRST.fullmatch(s)
    if match:
        d, m, y = match.groups()
        if not d.isdigit():
            m, d = d, m
        month = _MONTHS.get(m.casefold())
        if month:
            value = iso_date(y, month, d)
            return Value("date", "DD Month YYYY", iso=value) if value else INVALID_DATE
    return None


def measure(token: str) -> float | None:
    """Keep unsafe magnitudes out of binary64 sums and squared deviations.

    At ≤1,000,000 rows, magnitudes of 1e149 leave room for O(n*x²).
    Decimal round-trip checks reject lossy inputs, including large integer keys.
    """
    if len(token) > 256:
        return None
    try:
        num = float(token)
        if not isfinite(num) or abs(num) > 1e149 or (num and abs(num) < 1e-145):
            return None
        if abs(num) >= 2**53 and "e" not in token.lower():
            return None
        if (len(token) > 15 or "e" in token.lower()) and Decimal(str(num)) != Decimal(token):
            return None
        return num
    except (ValueError, InvalidOperation):
        return None


def numeric(s: str, region: str) -> Value:
    negative = s.startswith("(") and s.endswith(")")
    s = s[1:-1] if negative else s
    match = _NUMBER.fullmatch(s.replace("\xa0", " ").replace("\u202f", " "))
    if not match:
        return TEXT
    sign, prefix, body, exp, suffix = match.groups()
    body = body.rstrip()
    if (prefix and suffix) or (negative and sign):
        return INVALID_NUMBER
    decimals = _DECIMAL.fullmatch(body)
    groups = _GROUPED.fullmatch(body)
    if groups and groups[2] == groups[3]:
        groups = None
    ambiguous = groups and decimals and groups[1] != "0"
    if ambiguous and region == "auto":
        decimal = body.replace(",", ".")
        integer = body.replace(groups[2], "")
        head = ("-" if negative else sign) + prefix
        kind = "percent" if suffix == "%" else "money" if prefix or suffix else "decimal"
        return Value(
            kind,
            prefix + "1,234 | 1.234" + suffix,
            options=tuple(head + x + (exp or "") + suffix for x in (decimal, integer)),
        )
    if ambiguous and groups[2] == ("," if region == "us" else "."):
        decimals = None
    fmt = "1234"
    if decimals:
        fmt = "1234" + decimals[1] + "56"
        body = body.replace(",", ".")
    elif groups:
        fmt = "1" + groups[2] + "234" + ((groups[3] + "56") if groups[3] else "")
        body = body.replace(groups[2], "").replace(",", ".")
    elif not body.isdigit():
        return INVALID_NUMBER
    num = measure(("-" if negative else sign) + body + (exp or ""))
    kind = "integer" if not decimals and not exp and not (groups and groups[3]) else "decimal"
    if exp:
        fmt = "1.25e-05"
    if negative:
        fmt = "(" + fmt + ")"
    if suffix == "%":
        kind = "percent"
        fmt += "%"
    elif prefix or suffix:
        kind = "money"
        fmt = prefix + fmt + suffix
    return Value(kind, fmt, num)


def recognize(value: str, region: str = "auto") -> Value:
    """Parse only for analysis. Never overwrite the original bytes or comparison key."""
    s = value.strip()
    if not s:
        return TEXT
    if s.isascii() and s.isdigit():
        if len(s) > 1 and s[0] == "0":
            return LEADING
        if len(s) == 8 and s[:2] in {"18", "19", "20", "21"}:
            iso = iso_date(s[:4], s[4:6], s[6:])
            if iso:
                return Value("date", "YYYYMMDD", iso=iso)
        return Value("integer", "1234", float(s) if len(s) < 16 else measure(s))
    if s.casefold() in _BOOL:
        return Value("boolean", "boolean")
    if len(s) > 128:
        return TEXT
    if not s.isascii() or not s.isalpha():
        dt = temporal(s, region)
        if dt:
            return dt
    if s[0] in ".,0123456789-+($€₽£":
        return numeric(s, region)
    return TEXT
