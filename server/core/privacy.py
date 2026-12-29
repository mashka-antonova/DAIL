"""Whole-value redaction for names, personal samples and assistant input."""

import re
import unicodedata

# Hide whole fields, never partially mask credentials. Only the explicit personal
# option can include cell examples, and even there sensitive columns stay hidden.
SENSITIVE = re.compile(
    r"password|passwd|passphrase|парол|секрет|токен|ключ.{0,8}api|api.{0,8}ключ|"
    r"authorization|(?:bearer|basic)\s|secret|(?:api|access|private|signing|auth|ssh)[\W_]*key|"
    r"access[\W_]*token|refresh[\W_]*token|token|cookie|(?:^|[\W_])(pwd|jwt|pass)(?:[\W_]|$)|"
    r"-----begin|sk[-_](?:proj-|live_|test_)?[a-z0-9_-]{6,}|gh[pours]_|github_pat_|"
    r"akia[a-z0-9]{16}|eyj[a-z0-9_-]{5,}\.|[a-z0-9_+-]{30,}|"
    r"[a-z]{2,20}://|[a-z]:[\\/]|\\\\|(?:^|[\s\(\[\"'=])(?:~?/\w|\.{1,2}[\\/])|%[\w]+%[\\/]|"
    r"(?:^|[\s(])[\w.-]+\\[\w.-]+|(?:^|[\s(])(?:home|users|documents|appdata)/",
    re.IGNORECASE,
)

_VISIBLE_CONTROLS = {"\n": "↵", "\r": "↵", "\t": "⇥"}


def private(value: object) -> bool:
    """Check normalised text, including secrets disguised by invisible characters."""
    text = str(value)
    if len(text) > 4096:
        return True
    probe = unicodedata.normalize("NFKC", text)
    if not probe.isprintable():
        probe = "".join(c for c in probe if unicodedata.category(c) != "Cf")
    return SENSITIVE.search(probe) is not None


def safe(value: object) -> str:
    """Preserve the original spelling, but neutralise formulas and control characters."""
    literal = str(value)
    if private(literal):
        return "•••"
    if not literal.isprintable():
        literal = "".join(
            _VISIBLE_CONTROLS.get(c, c)
            for c in literal
            if c in _VISIBLE_CONTROLS or unicodedata.category(c) not in ("Cc", "Cf", "Cs")
        )
    if literal.lstrip().startswith(("=", "+", "-", "@")):
        literal = "'" + literal
    return (literal[:240] + "…" if len(literal) > 240 else literal) or "∅"
