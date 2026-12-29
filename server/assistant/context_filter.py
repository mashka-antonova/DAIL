"""Screen free text and cell matches before previewing a restricted assistant request."""

import re
import unicodedata

import pyarrow as pa
import pyarrow.compute as pc
import pyarrow.parquet as pq

from server.core.privacy import private
from server.projects.import_csv import BATCH_ROWS

ALIAS = re.compile(r"(?<!\w)column_[0-9]+(?!\w)", re.IGNORECASE)
SENSITIVE_TEXT = re.compile(
    r"@|[/\\]|\.csv\b|https?:|www\.|\d|[=<>]|"
    r"\b(?:пароль|логин|почта|паспорт|фио|адрес|инн|снилс|e-?mail|ssn|login|phone)\b",
    re.IGNORECASE,
)


def normal(text):
    return unicodedata.normalize("NFKC", text).strip()


def names_pattern(names):
    names = sorted((s for s in names if s and len(s) <= 2000), key=len, reverse=True)
    if not names:
        return None
    return re.compile(r"(?<!\w)(?:" + "|".join(map(re.escape, names)) + r")(?!\w)", re.IGNORECASE)


def risky(text, aliases, names):
    if any(unicodedata.category(c) in {"Cf", "Cs", "Cc"} and c != "\n" for c in text):
        return True
    if private(text) or set(ALIAS.findall(text)) - aliases:
        return True
    plain = ALIAS.sub(" ", text)
    return bool(SENSITIVE_TEXT.search(plain) or (names and names.search(plain)))


def cell_matches(path, texts, limit_span=None):
    """Return matching excerpts of the input texts, never values from the file.

    Check bounded phrases in batches. This supplements, but cannot replace, manual
    review for personal information in free text or paraphrases.
    """
    lookup = {}
    for index, raw in enumerate(texts):
        # Preserve offsets, including when an alias precedes the ranking limit.
        text = ALIAS.sub(lambda m: " " * len(m[0]), raw)
        spans = list(re.finditer(r"\w+", text))
        for i, word in enumerate(spans):
            ends = spans[i : i + 8]
            if not i and len(spans) > 8:
                ends.append(spans[-1])
            for end in ends:
                if index == 0 and word is end and word.span() == limit_span:
                    continue
                fragment = text[word.start() : end.end()]
                key = unicodedata.normalize("NFKD", fragment.lower())
                lookup.setdefault(key, {})[index] = fragment
    if not lookup:
        return {}
    candidates = pa.array(list(lookup))
    sources = list(lookup.values())
    matched = {}
    with pq.ParquetFile(path) as file:
        for batch in file.iter_batches(batch_size=BATCH_ROWS, use_threads=False):
            for col in batch.columns:
                values = pc.utf8_normalize(pc.utf8_lower(pc.utf8_trim_whitespace(col)), form="NFKD")
                for pos in pc.unique(pc.index_in(values, value_set=candidates)).to_pylist():
                    if pos is not None:
                        matched.update(sources[pos])
                        # The question itself blocks sending. Extra matches in
                        # optional descriptions can no longer change this.
                        if 0 in matched:
                            return matched
    return matched
