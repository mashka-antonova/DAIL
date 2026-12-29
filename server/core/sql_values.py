"""Shared SQL conversions for local queries, audit checks and the project analyst.

Pass only expressions built from known technical IDs. Bind filter values separately.
"""

# Fixed grammar, shared by the Python parameter validator and DuckDB's RE2.
# Up to 10^6 values of DECIMAL(30,12) fit in a DECIMAL(38,12) sum.
NUMBER_PATTERN = (
    r"[+-]?(?:(?:[0-9]+|[0-9]{1,3}(?:[   ][0-9]{3})+)(?:[.,][0-9]{1,12})?|[.,][0-9]{1,12})"
)
NUMBER_TYPE = "DECIMAL(30,12)"
_DATE_TEXT = (
    r"(?:[0-9]{4}-[0-9]{2}-[0-9]{2}|[0-9]{1,2}\.[0-9]{1,2}\.[0-9]{4})"
    r"(?:[ T][0-9]{2}:[0-9]{2}(?::[0-9]{2}(?:\.[0-9]{1,6})?)?)?"
)
# Python str.isspace(): Unicode separators, line/record breaks and NEL.
# DuckDB's trim with a long Unicode character list is costly on wide CSVs.
_SPACE = r"\x09-\x0d\x1c-\x1f\x{85}\p{Z}"


def clean_text(col: str) -> str:
    return f"regexp_replace({col}, '^[{_SPACE}]+|[{_SPACE}]+$', '', 'g')"


def is_filled(col: str) -> str:
    return f"regexp_matches({col}, '[^{_SPACE}]')"


def as_number(col: str) -> str:
    cleaned = clean_text(col)
    return (
        f"CASE WHEN regexp_full_match({cleaned}, '{NUMBER_PATTERN}') "
        f"THEN try_cast(translate({cleaned}, ',   ', '.') AS {NUMBER_TYPE}) END"
    )


def as_timestamp(col: str) -> str:
    # Accept dates and local date-times; do not silently infer a timezone or
    # a locale for ambiguous slash dates. Reject non-calendar dates and year 0.
    cleaned = clean_text(col)
    return (
        f"CASE WHEN regexp_full_match({cleaned}, '{_DATE_TEXT}') "
        f"AND NOT regexp_matches({cleaned}, '^(0000-|[0-9]{{1,2}}[.][0-9]{{1,2}}[.]0000)') THEN "
        f"try_strptime(replace({cleaned}, 'T', ' '), ['%Y-%m-%d', '%d.%m.%Y', '%Y-%m-%d %H:%M', "
        "'%d.%m.%Y %H:%M', '%Y-%m-%d %H:%M:%S', '%d.%m.%Y %H:%M:%S', "
        "'%Y-%m-%d %H:%M:%S.%f', '%d.%m.%Y %H:%M:%S.%f']) END"
    )


def as_date(col: str) -> str:
    return f"({as_timestamp(col)})::DATE"
